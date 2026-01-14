import { ethers, Log } from 'ethers'
import polly from 'polly-js'

import { prisma } from '../db'
import { CronTaskBase } from './CronTaskBase'

interface BlockRange {
  fromBlock: number
  toBlock: number
}

interface MonitorTaskConfig {
  provider: ethers.JsonRpcProvider
  logSelector: (blockRange: BlockRange, provider: ethers.JsonRpcProvider) => Promise<ethers.Log[]>
  logProcessor: (log: Log, tx: any, chainId: number, blockTimestamp: number) => Promise<void>
  batchNum?: number
  cronExpression?: string
  taskName?: string
  runOnInit?: boolean
  /**
   * 严格模式：如果为 true，logProcessor 处理失败会回滚整个事务
   * 如果为 false（默认），会跳过失败的 log 继续处理，防止卡死
   */
  strictMode?: boolean
}

export class MonitorTask extends CronTaskBase {
  private provider: ethers.JsonRpcProvider
  private chainId: number
  private readonly logSelector: (blockRange: BlockRange, provider: ethers.JsonRpcProvider) => Promise<ethers.Log[]>
  private readonly logProcessor: (log: Log, tx: any, chainId: number, blockTimestamp: number) => Promise<void>
  private readonly batchNum: number
  private readonly strictMode: boolean
  private blockTimestampCache: Map<number, number> = new Map()

  private constructor(chainId: number, config: MonitorTaskConfig) {
    super(config.cronExpression ?? '* * * * *', config.taskName ?? '', config.runOnInit ?? false)
    this.chainId = chainId
    this.provider = config.provider
    this.logSelector = config.logSelector
    this.logProcessor = config.logProcessor
    this.batchNum = config.batchNum ?? 1000
    this.strictMode = config.strictMode ?? false
  }

  static async create(config: MonitorTaskConfig): Promise<MonitorTask> {
    const networkInfo = await config.provider.getNetwork()
    const chainId = Number(networkInfo.chainId)

    // 初始化 monitor status
    const monitorStatus = await prisma.monitorStatus.findFirst({
      where: { chainId },
    })
    if (!monitorStatus) {
      const blockNumber = await config.provider.getBlockNumber()
      await prisma.monitorStatus.create({
        data: {
          chainId,
          syncBlockNumber: blockNumber,
        },
      })
      console.log('monitor status for chainId: %s created', chainId)
    }

    return new MonitorTask(chainId, config)
  }

  async startTask() {
    try {
      const targetBlockNumber = await polly()
        .waitAndRetry(3)
        .executeForPromise(() => this.provider.getBlockNumber())
      let blockRange = await this.getBlockRange(this.chainId, targetBlockNumber)

      if (blockRange.fromBlock > blockRange.toBlock) {
        console.log(`[${new Date().toLocaleString()}] No new blocks to process`)
        return
      }

      console.log(`[${new Date().toLocaleString()}] Scanning blocks ${blockRange.fromBlock} to ${blockRange.toBlock}`)

      while (blockRange.fromBlock <= blockRange.toBlock) {
        const logs = await polly()
          .waitAndRetry(3)
          .executeForPromise(() => this.logSelector(blockRange, this.provider))
        // group logs by block number, and then sort logs by block number
        const sortedGroupedLogs = await this.getSortedGroupedLogs(logs)
        let lastProcessedBlock = blockRange.fromBlock - 1

        for (const logsInBlock of sortedGroupedLogs) {
          const processingBlockNumber = logsInBlock[0].blockNumber
          // 只在 log 数量大于 10 时才打印
          if (logsInBlock.length > 10) {
            console.log(`Processing block ${processingBlockNumber}, has ${logsInBlock.length} logs`)
          }

          // 获取区块时间戳（缓存）
          let blockTimestamp = this.blockTimestampCache.get(processingBlockNumber)
          if (blockTimestamp === undefined) {
            const block = await this.provider.getBlock(processingBlockNumber)
            blockTimestamp = block ? block.timestamp : 0
            this.blockTimestampCache.set(processingBlockNumber, blockTimestamp)
          }

          // 使用 polly 重试事务（最多重试 3 次）
          await polly()
            .waitAndRetry(3)
            .executeForPromise(async () => {
              await prisma.$transaction(
                async tx => {
                  for (const log of logsInBlock) {
                    try {
                      await this.logProcessor(log, tx, this.chainId, blockTimestamp!)
                    } catch (e) {
                      console.error('Error processing log in tx %s:', log.transactionHash, e)
                      if (this.strictMode) {
                        // 严格模式下抛出错误，回滚事务
                        throw e
                      }
                      // 非严格模式下继续处理下一个 log
                    }
                  }
                  await tx.monitorStatus.update({
                    where: { chainId: this.chainId },
                    data: { syncBlockNumber: processingBlockNumber },
                  })
                },
                {
                  timeout: 300000, // 事务执行超时：5 分钟
                  maxWait: 30000, // 等待获取连接超时：30 秒
                },
              )
            })
          lastProcessedBlock = processingBlockNumber
        }

        // 只在最后处理的区块小于 toBlock 时才更新（避免重复更新）
        if (lastProcessedBlock < blockRange.toBlock) {
          await prisma.monitorStatus.update({
            where: { chainId: this.chainId },
            data: { syncBlockNumber: blockRange.toBlock },
          })
        }

        console.log(`Block events processed from block ${blockRange.fromBlock} to block ${blockRange.toBlock}`)
        blockRange = await this.getBlockRange(this.chainId, targetBlockNumber)
      }
    } catch (error) {
      console.error('Error in startTask:', error)
      // await sendErrorAlert(error as Error, `MonitorTask 扫块错误 (chainId: ${this.chainId})`)
      throw error
    }
  }

  private async getBlockRange(chainId: number, targetBlockNumber: number): Promise<BlockRange> {
    const status =
      (await prisma.monitorStatus.findUnique({
        where: { chainId },
      })) ??
      (await prisma.monitorStatus.create({
        data: {
          chainId,
          syncBlockNumber: targetBlockNumber,
        },
      }))
    let toBlock = targetBlockNumber
    if (targetBlockNumber - status.syncBlockNumber > this.batchNum) {
      toBlock = status.syncBlockNumber + this.batchNum
    }
    return { fromBlock: status.syncBlockNumber + 1, toBlock }
  }

  private async getSortedGroupedLogs(logs: ethers.Log[]) {
    if (!logs.length) return []
    const groupedLogs = logs.reduce(
      (res, log) => {
        const blockNumber = log.blockNumber
        if (!res[blockNumber]) {
          res[blockNumber] = []
        }
        res[blockNumber].push(log)
        return res
      },
      {} as { [key: number]: ethers.Log[] },
    )
    return Object.keys(groupedLogs)
      .sort((a, b) => parseInt(a) - parseInt(b))
      .map(blockNumber => groupedLogs[parseInt(blockNumber)])
  }
}
