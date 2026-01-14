# Four Launch Monitor

一个基于 TypeScript 的区块链事件监控系统，使用 Cron 任务定期扫描链上事件并存储到数据库。

## 功能特性

- 🔄 **自动化监控**: 基于 Cron 表达式的定时任务，持续监控区块链事件
- 📦 **批量处理**: 支持批量扫描区块，可配置每次处理的区块数量
- 🔁 **失败重试**: 内置重试机制（polly-js），提高稳定性
- 💾 **进度持久化**: 自动保存扫描进度，支持断点续传
- 🎯 **灵活配置**: 支持自定义日志选择器和处理器
- 🛡️ **事务安全**: 使用 Prisma 事务确保数据一致性
- 📊 **区块时间戳缓存**: 优化性能，减少 RPC 调用

## 技术栈

- **Node.js** >= 18.12
- **TypeScript** 5.1
- **ethers.js** 6.x - 以太坊交互
- **Prisma** 7.x - 数据库 ORM
- **cron** - 定时任务调度
- **polly-js** - 重试机制

## 快速开始

### 1. 安装依赖

```bash
yarn install
```

### 2. 配置数据库

创建 `.env` 文件并配置数据库连接：

```bash
DATABASE_URL="mysql://user:password@localhost:3306/database"
```

### 3. 初始化数据库

```bash
# 生成 Prisma Client
npx prisma generate

# 运行数据库迁移
npx prisma migrate deploy
```

### 4. 构建和运行

```bash
# 构建项目
yarn build

# 运行
yarn start
```

## 开发指南

### 开发命令

```bash
# 开发模式（监听文件变化）
yarn build:watch

# 代码检查
yarn lint

# 代码格式化
yarn prettier

# 清理构建产物
yarn clean
```

### 数据库操作

```bash
# 创建新的迁移
npx prisma migrate dev --name migration_name

# 打开 Prisma Studio（可视化数据库管理）
npx prisma studio
```

## 核心概念

### MonitorTask

`MonitorTask` 是核心监控类，负责扫描和处理区块链事件：

```typescript
import { MonitorTask } from './src/crons/MonitorTask'
import { ethers } from 'ethers'

const provider = new ethers.JsonRpcProvider('YOUR_RPC_URL')

const task = await MonitorTask.create({
  provider,
  // 定义如何获取日志
  logSelector: async (blockRange, provider) => {
    return await provider.getLogs({
      fromBlock: blockRange.fromBlock,
      toBlock: blockRange.toBlock,
      // 添加你的过滤条件
    })
  },
  // 定义如何处理日志
  logProcessor: async (log, tx, chainId, blockTimestamp) => {
    // 在这里处理日志并存储到数据库
    // tx 是 Prisma 事务对象
  },
  batchNum: 1000, // 每次扫描的区块数
  cronExpression: '* * * * *', // 每分钟执行一次
  strictMode: false, // false: 跳过失败的日志继续处理
})

task.start()
```

### 工作流程

1. **初始化**: 创建 `MonitorTask` 实例时自动初始化 `MonitorStatus` 表
2. **获取区块范围**: 从数据库读取上次扫描的区块号，计算本次扫描范围
3. **获取日志**: 调用 `logSelector` 获取指定范围的日志
4. **分组处理**: 按区块号分组日志，逐个区块处理
5. **事务处理**: 在数据库事务中处理每个区块的日志并更新进度
6. **重试机制**: 失败时自动重试（最多 3 次）

### 配置选项

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `provider` | `JsonRpcProvider` | 必填 | ethers.js provider 实例 |
| `logSelector` | `Function` | 必填 | 日志选择器函数 |
| `logProcessor` | `Function` | 必填 | 日志处理器函数 |
| `batchNum` | `number` | 1000 | 每次扫描的最大区块数 |
| `cronExpression` | `string` | `'* * * * *'` | Cron 表达式 |
| `taskName` | `string` | `''` | 任务名称（用于日志） |
| `runOnInit` | `boolean` | `false` | 启动时立即执行一次 |
| `strictMode` | `boolean` | `false` | 严格模式：true 时任何日志处理失败会回滚事务 |

## 项目结构

```
.
├── src/
│   ├── crons/
│   │   ├── CronTaskBase.ts    # Cron 任务基类
│   │   └── MonitorTask.ts     # 区块链监控任务
│   ├── db.ts                  # Prisma 客户端
│   └── main.ts                # 入口文件
├── prisma/
│   └── schema.prisma          # 数据库模型定义
├── build/                     # 构建输出目录
└── generated/                 # Prisma 生成的代码
```

## License

Apache-2.0
