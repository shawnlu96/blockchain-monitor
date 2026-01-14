# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

这是一个基于 TypeScript 的区块链事件监控系统，使用 Cron 任务定期扫描链上事件并存储到数据库。

## 开发命令

### 构建和运行
```bash
# 安装依赖
yarn install

# 构建项目
yarn build

# 监听模式构建（开发时使用）
yarn build:watch

# 运行程序
yarn start

# 清理构建产物
yarn clean
```

### 代码质量
```bash
# 运行 ESLint 检查
yarn lint

# 格式化代码（Prettier）
yarn prettier
```

### 数据库操作（Prisma）
```bash
# 生成 Prisma Client
npx prisma generate

# 创建数据库迁移
npx prisma migrate dev

# 部署数据库迁移
npx prisma migrate deploy

# 打开 Prisma Studio（数据库可视化工具）
npx prisma studio
```

## 核心架构

### 1. Cron 任务系统

项目使用基于类的 Cron 任务架构，由两个核心组件构成：

- **CronTaskBase** (`src/crons/CronTaskBase.ts`): 所有定时任务的抽象基类
  - 封装了 `cron` 库的使用
  - 提供统一的任务启动/停止接口
  - 内置日志记录（使用 `tslog`）
  - 关键方法：`startTask()` (抽象方法，子类必须实现)

- **MonitorTask** (`src/crons/MonitorTask.ts`): 区块链事件监控任务的实现
  - 继承自 `CronTaskBase`
  - 使用工厂模式创建（`MonitorTask.create()`）
  - 自动管理区块扫描进度（通过 Prisma）
  - 支持批量处理（`batchNum`）
  - 包含重试机制（使用 `polly-js`）
  - 支持严格模式和非严格模式（`strictMode`）

### 2. MonitorTask 工作流程

MonitorTask 的核心职责是扫描区块链事件：

1. **初始化**：通过 `MonitorTask.create()` 创建实例
   - 自动获取 chainId
   - 初始化或读取 `MonitorStatus`（记录当前扫描进度）

2. **区块扫描**：`startTask()` 方法的执行流程
   - 获取目标区块号（`targetBlockNumber`）
   - 计算扫描范围（`fromBlock` 到 `toBlock`）
   - 调用 `logSelector` 获取日志
   - 按区块号分组和排序日志
   - 对每个区块的日志：
     - 获取区块时间戳（带缓存）
     - 在数据库事务中处理所有日志（调用 `logProcessor`）
     - 更新 `MonitorStatus.syncBlockNumber`
   - 使用 `polly` 实现重试（最多 3 次）

3. **配置参数**：
   - `provider`: ethers.js JsonRpcProvider 实例
   - `logSelector`: 函数，接收区块范围，返回 Log 数组
   - `logProcessor`: 函数，处理单个 Log（在事务上下文中执行）
   - `batchNum`: 每次扫描的最大区块数（默认 1000）
   - `strictMode`:
     - `true`: 任何 log 处理失败会回滚整个事务
     - `false` (默认): 跳过失败的 log，继续处理

### 3. 数据库层

- **Prisma Client**: 通过 `src/db.ts` 导出的单例
- **Schema 位置**: `prisma/schema.prisma`
- **生成的代码**: `generated/prisma` (已在 `.gitignore` 中)
- **核心模型**:
  - `MonitorStatus`: 存储每条链的扫描进度
    - `chainId`: 链 ID（主键）
    - `syncBlockNumber`: 当前已同步的区块号

### 4. 依赖关系图

```
main.ts (入口点)
    ↓
MonitorTask (业务逻辑)
    ↓
CronTaskBase (Cron 抽象层)
    ↓
[cron, ethers, polly, prisma]
```

## 技术栈特点

- **ESM 模块系统**: 使用 `"type": "module"` 和 ESM 导入
- **路径别名**: 使用 `tsc-alias` 处理 TypeScript 路径映射
- **TypeScript 配置**: 相对宽松（`noImplicitAny: false`，`strictNullChecks: false`）
- **Node.js 版本**: >= 18.12（使用 Volta 锁定在 18.12.1）

## 添加新的监控任务

1. 实现 `MonitorTaskConfig` 的 `logSelector` 和 `logProcessor`
2. 调用 `MonitorTask.create(config)` 创建实例
3. 调用 `.start()` 启动定时任务
4. （可选）在 Prisma schema 中添加新的数据模型用于存储事件数据

## Prisma Client 导入路径

注意：由于 Prisma Client 生成到 `generated/prisma`，导入路径是：
```typescript
import { PrismaClient } from '@prisma/client/extension'
```

而不是标准的 `@prisma/client`。
