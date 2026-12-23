
更新日期：2026-12-17。根据当前 `chiplet-rest` 代码整理，并核对测试环境实际查询响应。本文仅包含用户端接口，管理端审核接口不在此范围内。

## 1. 接入信息

| 项目 | 内容 |
| --- | --- |
| 生产环境域名 | `https://www.eda.cn` |
| API 基地址 | `https://www.eda.cn/api/plugin` |
| 请求、响应编码 | UTF-8 |
| 登录凭据 | 请求头 `X-Token: <登录后获取的Token>` |
| JSON 请求 | `Content-Type: application/json` |
| 上传请求 | `multipart/form-data`，文件字段名为 `file` |
| 业务成功标识 | `code === 200000` |

下文接口路径均相对于 API 基地址。例如 `GET /plugins` 的完整地址为：

```text
https://www.eda.cn/api/plugin/plugins
```

**前端迁移时不能只替换域名：**

1. 原项目路径前缀为 `/api/v1`，当前路径前缀为 `/api/plugin`。
2. 插件文件必须调用新封装的 `POST /uploads`，上传后立即绑定当前用户。
3. 上传返回的 `result.id` 是上传记录 ID；提交、重新提交时通过 `uploadId` 引用。
4. 响应使用项目的 `code/message/result` 结构，分页信息在响应顶层。
5. 当前测试环境的时间字段为毫秒时间戳，不是 ISO 时间字符串。

本文示例中的 `demo-plugin`、ID、昵称和文件地址均为示例值；实际对接以接口返回为准，文档不包含真实 Token。

## 2. 接口总览

| 序号 | 方法 | 路径 | 用途 | 需要登录 |
| --- | --- | --- | --- | --- |
| 1 | POST | `/uploads` | 上传插件文件并生成上传记录 | 是 |
| 2 | GET | `/uploads` | 查询当前用户的上传历史 | 是 |
| 3 | POST | `/submissions` | 新增插件审核申请 | 是 |
| 4 | GET | `/submissions` | 分页查询当前用户的审核申请 | 是 |
| 5 | GET | `/submissions/{id}` | 查询当前用户的申请详情 | 是 |
| 6 | POST | `/submissions/{id}/resubmit` | 重新提交被驳回的申请 | 是 |
| 7 | GET | `/plugins` | 查询市场中的已上架插件 | 否 |
| 8 | GET | `/plugins/{name}` | 查询插件详情 | 否 |
| 9 | GET | `/plugins/{name}/versions` | 查询已审核版本列表 | 否 |
| 10 | GET | `/plugins/{name}/versions/{version}` | 查询指定版本的安装信息 | 否 |

上传记录、审核申请仅能由所属用户访问。用户 ID 从登录凭据获取，不由前端传入。

## 3. 公共响应与字段

### 3.1 普通成功响应

```json
{
  "code": 200000,
  "message": "success",
  "result": {}
}
```

`result` 的具体内容见各接口。必须判断业务 `code`，不能仅凭 HTTP 200 判断成功。

### 3.2 分页响应

```json
{
  "code": 200000,
  "message": "success",
  "pageSize": 10,
  "pageNum": 1,
  "pages": 1,
  "total": 1,
  "result": []
}
```

上面仅展示分页结构，实际 `result` 为当前页记录数组。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| pageNum | integer | 当前页码，从 1 开始 |
| pageSize | integer | 每页条数 |
| pages | integer | 总页数 |
| total | integer | 总条数 |
| result | array / null | 当前页数据 |

无匹配记录时，当前不同查询分支可能返回 `result: []` 或 `result: null`；部分提前返回的空分页中，页码和每页条数为 `0`。前端取列表时可使用 `response.result ?? []`。

公共分页请求参数：

| 参数 | 位置 | 类型 | 必填 | 默认值 |
| --- | --- | --- | --- | --- |
| pageNum | Query | integer | 否 | 1 |
| pageSize | Query | integer | 否 | 10 |

页码、每页条数按正整数传入。

### 3.3 错误响应

```json
{
  "code": 40002,
  "message": "请登录！",
  "result": null
}
```

| code | 含义 |
| --- | --- |
| 200000 | 业务成功 |
| 40002 | 未获取到登录用户 |
| 50000 | 常见业务异常，例如插件不存在、重复提交、文件与申请不一致 |
| 500000 | 未单独处理的运行时异常，通常返回“系统开小差啦” |

上述为当前代码的常见业务码，不能将其视为 HTTP 状态码；参数错误、上传超限或网关错误还可能通过其他 HTTP 状态返回。前端展示服务端返回的 `message`。

### 3.4 文件信息 Artifact

```json
{
  "url": "https://www.eda.cn/data/common/demo-plugin-1.0.0.zip",
  "sha512": "<128位十六进制SHA-512摘要>",
  "size": 373
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| url | string | 文件下载地址；使用接口返回值，不在前端自行拼接 |
| sha512 | string | SHA-512 摘要，128 位十六进制字符串 |
| size | integer | 文件字节数 |

### 3.5 兼容信息 Compatibility

```json
{
  "dsh": ">=1.0.0 <2.0.0",
  "minManagerVersion": "1.0.0"
}
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| dsh | string | 否 | 桌面端版本范围，最多 128 个字符 |
| minManagerVersion | string | 否 | 插件管理器最低版本，最多 128 个字符 |

版本号使用完整的语义化版本，例如 `1.0.0`、`1.0.0-rc.1`。范围可使用 `>=1.0.0 <2.0.0`、`^1.2.3`、`~1.2.3`、`*` 等当前规则支持的写法；当前不接受 `1.2` 这种简写或 `||` 表达式。

未传 `dsh` 时，后端从 ZIP 内 `package.json.engines.dsh` 提取；两者都提供时，字符串内容必须一致。未提供的兼容字段在返回结果中可能不存在。

### 3.6 时间与 ID

- `id`、`uploadId`：JSON 整数。上传记录 ID 与申请 ID 是不同业务对象的 ID，不能混用。
- `publisher.id`：当前返回为字符串。
- `createTime`、`updateTime`、`submittedAt`、`publishedAt`：测试环境当前返回毫秒时间戳，例如 `1797419191000`；允许为空，不要求前端传入。
- 数据库维护创建和更新时间。上传、提交等写入接口直接返回时，时间字段可能尚未回填；需要最终时间时，查询上传历史或申请详情。

## 4. 上传插件文件

```http
POST /uploads
X-Token: <Token>
Content-Type: multipart/form-data; boundary=...
```

完整地址：`https://www.eda.cn/api/plugin/uploads`。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| file | multipart 表单 | File | 是 | 插件 ZIP 文件 |

文件参数与原普通文件上传接口的 `file` 参数一致。新接口在保存文件后，额外保存当前用户的上传记录、文件摘要和大小。

应用配置单文件最大 `100MB`、整次 multipart 请求最大 `100MB`。ZIP 的解析和插件信息核对发生在提交审核时；上传成功不代表安装包已经通过内容校验。

响应示例：

```json
{
  "code": 200000,
  "message": "success",
  "result": {
    "id": 101,
    "fileName": "demo-plugin-1.0.0.zip",
    "artifact": {
      "url": "https://www.eda.cn/data/common/demo-plugin-1.0.0.zip",
      "sha512": "<128位十六进制SHA-512摘要>",
      "size": 373
    },
    "createTime": null
  }
}
```

| result 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | integer | 上传记录 ID，提交时作为 `uploadId` |
| fileName | string | 上传文件的原始名称 |
| artifact | object | 文件信息，见 3.4 |
| createTime | integer / null | 创建时间；上传直接返回时可能为空，历史查询可获取 |

浏览器调用示例：

```javascript
const form = new FormData();
form.append('file', file); // file 为用户选择的 ZIP 文件

const response = await fetch('https://www.eda.cn/api/plugin/uploads', {
  method: 'POST',
  headers: { 'X-Token': token },
  body: form
});
const body = await response.json();
if (!response.ok || body.code !== 200000) {
  throw new Error(body.message || '上传失败');
}
const uploadId = body.result.id;
```

使用 `FormData` 时让浏览器生成 `Content-Type` 和 boundary，无需手动设置该请求头。

## 5. 查询上传历史

```http
GET /uploads?pageNum=1&pageSize=10
X-Token: <Token>
```

Query 参数仅包含公共分页参数。返回当前用户的上传记录，包含尚未提交审核的文件，按创建时间倒序排列。

响应为分页结构，`result` 中每项与上传响应的文件对象相同：

```json
{
  "code": 200000,
  "message": "success",
  "pageSize": 10,
  "pageNum": 1,
  "pages": 1,
  "total": 1,
  "result": [
    {
      "id": 101,
      "fileName": "demo-plugin-1.0.0.zip",
      "artifact": {
        "url": "https://www.eda.cn/data/common/demo-plugin-1.0.0.zip",
        "sha512": "<128位十六进制SHA-512摘要>",
        "size": 373
      },
      "createTime": 1797418650000
    }
  ]
}
```

该列表不包含申请审核状态；审核状态通过申请接口查询。

## 6. 新增审核申请

```http
POST /submissions
X-Token: <Token>
Content-Type: application/json
```

### 6.1 请求参数

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| uploadId | integer | 是 | `POST /uploads` 返回的 `result.id`，必须属于当前用户 |
| manifest | object | 是 | ZIP 内的 `package.json` 内容；后端仍会下载实际文件并解析核对 |
| name | string | 是 | 插件包名，须与实际 ZIP 一致，最长 214 个字符 |
| version | string | 是 | 完整语义化版本号，须与实际 ZIP 一致，最长 128 个字符 |
| displayName | string | 是 | 展示名称，非空，数据库长度上限 120 |
| description | string | 否 | 插件描述，默认空字符串 |
| category | string | 是 | 插件分类，见下表；首次建立插件记录需要该字段 |
| iconUrl | string | 否 | 图标地址，数据库长度上限 2048 |
| repositoryUrl | string | 否 | 源码仓库地址，数据库长度上限 2048 |
| releaseNotes | string | 否 | 本次版本说明 |
| compatibility | object | 否 | 兼容要求，见 3.5 |
| source | object | 否 | 来源说明，随申请快照保存 |
| source.kind | string | 否 | 约定值：`registry`、`git`、`local`、`unknown`；默认 `unknown` |
| source.reference | string | 否 | 来源引用，例如仓库地址 |

分类约定：

| category | 含义 |
| --- | --- |
| pcb | PCB |
| schematic | 原理图 |
| library | 元件库 |
| manufacturing | 制造 |
| workflow | 工作流 |
| other | 其他 |

### 6.2 请求示例

```json
{
  "uploadId": 101,
  "name": "demo-plugin",
  "version": "1.0.0",
  "displayName": "示例插件",
  "description": "用于演示的插件",
  "category": "other",
  "iconUrl": null,
  "repositoryUrl": null,
  "releaseNotes": "首次发布",
  "manifest": {
    "name": "demo-plugin",
    "version": "1.0.0",
    "main": "index.js",
    "engines": {
      "dsh": ">=1.0.0 <2.0.0"
    }
  },
  "compatibility": {
    "dsh": ">=1.0.0 <2.0.0",
    "minManagerVersion": "1.0.0"
  },
  "source": {
    "kind": "local",
    "reference": "demo-plugin-1.0.0.zip"
  }
}
```

文件地址、SHA-512、大小从上传记录获取，前端无需在申请中重复传这些文件字段。

### 6.3 返回结果

返回普通成功响应，`result` 为“申请对象”，字段见第 8 节。新增成功后 `status` 为 `submitted`，`id` 为申请 ID。

后端会核对文件摘要，解析 ZIP 中的 `package.json`，并检查实际包名、版本与申请一致；包内声明的 `main`、`dsh.bundle.patch` 入口文件需要存在。

同名插件属于其他用户时不可提交。同一个插件版本为待审核或已发布时会被拒绝。被驳回后应使用第 9 节的重新提交接口。

## 7. 查询申请列表

```http
GET /submissions?pageNum=1&pageSize=10&status=SUBMITTED&keyword=demo
X-Token: <Token>
```

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| pageNum | Query | integer | 否 | 默认 1 |
| pageSize | Query | integer | 否 | 默认 10 |
| status | Query | string | 否 | 状态筛选，按下表传大写；不传则查询全部状态 |
| keyword | Query | string | 否 | 按插件包名或展示名称模糊查询 |

仅返回当前用户的申请，按创建时间倒序排列。响应为分页结构，`result` 中每项为第 8 节的申请对象。

**查询参数使用大写，返回状态使用小写：**

| 查询 status | 返回 status | 含义 |
| --- | --- | --- |
| SUBMITTED | submitted | 已提交，等待审核 |
| UNDER_REVIEW | under_review | 审核中 |
| APPROVED | approved | 审核通过 |
| REJECTED | rejected | 已驳回，可重新提交 |
| WITHDRAWN | withdrawn | 已撤回或下架相关状态，不等同于驳回 |

当前代码按传入值直接筛选，不会自动将小写转成大写，也没有专门为未知状态返回参数错误；前端应传表中的约定值。

## 8. 查询申请详情与申请对象

```http
GET /submissions/{id}
X-Token: <Token>
```

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| id | Path | integer | 是 | 申请 ID，不是上传记录 ID |

仅能查询当前用户的申请。不存在或不属于当前用户时返回“提交记录不存在”。

申请对象同时用于新增申请、申请列表、申请详情和重新提交响应。以下为已驳回申请的示例：

```json
{
  "code": 200000,
  "message": "success",
  "result": {
    "id": 201,
    "uploadId": 101,
    "status": "rejected",
    "pluginName": "demo-plugin",
    "version": "1.0.0",
    "submitter": "示例用户",
    "artifact": {
      "url": "https://www.eda.cn/data/common/demo-plugin-1.0.0.zip",
      "sha512": "<128位十六进制SHA-512摘要>",
      "size": 373
    },
    "releaseNotes": "首次发布",
    "submittedAt": 1797418650000,
    "updateTime": 1797418791000,
    "publishedAt": null,
    "rejectionReason": "请修改插件说明",
    "reviews": [
      {
        "decision": "reject",
        "comment": "请修改插件说明",
        "reviewer": null,
        "createTime": 1797418791000
      }
    ]
  }
}
```

| 申请字段 | 类型 | 说明 |
| --- | --- | --- |
| id | integer | 申请 ID |
| uploadId | integer | 该申请当前使用的上传记录 ID |
| status | string | 小写申请状态，见第 7 节 |
| pluginName | string | 插件包名；此处字段名是 `pluginName`，不是 `name` |
| version | string | 申请版本 |
| submitter | string / null | 提交者昵称 |
| artifact | object | 文件信息 |
| releaseNotes | string / null | 申请快照中的版本说明 |
| submittedAt | integer / null | 申请创建时间；重新提交复用原申请，因此仍为原创建时间 |
| updateTime | integer / null | 申请更新时间 |
| publishedAt | integer / null | 关联版本的发布时间 |
| rejectionReason | string / null | 申请当前为 `rejected` 时的驳回原因，其他状态为空 |
| reviews | array | 审核历史；尚无审核时为空数组，重新提交后仍保留原记录 |

审核历史项：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| decision | string | 小写决定：`approve`、`reject`、`withdraw`、`request_changes` |
| comment | string / null | 审核说明 |
| reviewer | null | 当前用户端接口固定返回空值 |
| createTime | integer / null | 审核记录创建时间 |

## 9. 重新提交被驳回的申请

```http
POST /submissions/{id}/resubmit
X-Token: <Token>
Content-Type: application/json
```

先用 `POST /uploads` 上传修改后的 ZIP，再调用本接口。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| id | Path | integer | 是 | 原被驳回的申请 ID |
| uploadId | JSON | integer | 是 | 新上传记录 ID，必须属于当前用户 |
| releaseNotes | JSON | string | 否 | 本次版本说明；建议每次明确传入，空字符串表示清空 |

```json
{
  "uploadId": 102,
  "releaseNotes": "按驳回意见修改"
}
```

仅支持当前为 `REJECTED` 的申请。新 ZIP 的包名和版本必须与原申请一致，本接口不用于改变插件名称或提交一个新的版本号。

成功后返回第 8 节的申请对象：申请 `id` 不变，`uploadId` 更新，状态恢复为 `submitted`，旧审核记录保留。

**版本说明的当前行为：**不传 `releaseNotes` 时，申请快照保留原说明，但关联版本的说明会被写为空；为了让申请详情与发布后的版本说明一致，前端应明确传入本次说明。此处按实际实现描述，不采用 VO 中“不传则保留原说明”的注释作为完整行为保证。

## 10. 查询市场插件列表

```http
GET /plugins?pageNum=1&pageSize=10&sortBy=updated
```

无需登录。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| pageNum | Query | integer | 否 | 默认 1 |
| pageSize | Query | integer | 否 | 默认 10 |
| keyword | Query | string | 否 | 按包名、展示名称或描述模糊查询 |
| category | Query | string | 否 | 分类，见第 6 节；不筛选时省略该参数 |
| sortBy | Query | string | 否 | `updated` 更新时间倒序，默认；`name` 包名升序；`created` 创建时间倒序 |
| desktopVersion | Query | string | 否 | 当前桌面端版本，例如 `1.2.0`，不是版本范围 |
| pluginManagerVersion | Query | string | 否 | 当前插件管理器版本，例如 `1.0.0` |

示例：

```text
GET /plugins?pageNum=1&pageSize=10&category=other&desktopVersion=1.2.0&pluginManagerVersion=1.0.0
```

只返回公开、已上架且有已审核版本的插件。每个插件只展示一条记录，`latestVersion` 取语义化版本号最高的已审核版本。

兼容筛选使用该最高版本的兼容要求；若它不兼容，插件会被筛除，不会自动改选旧版本。不传客户端版本参数时，不执行对应兼容筛选。当前带兼容条件的查询最多保留 1000 条匹配记录后分页，`total` 也受此上限影响。

响应示例：

```json
{
  "code": 200000,
  "message": "success",
  "pageSize": 10,
  "pageNum": 1,
  "pages": 1,
  "total": 1,
  "result": [
    {
      "name": "demo-plugin",
      "displayName": "示例插件",
      "description": "用于演示的插件",
      "category": "other",
      "iconUrl": null,
      "publisher": {
        "id": "10001",
        "name": "示例用户"
      },
      "latestVersion": "1.0.0",
      "compatibility": {
        "dsh": ">=1.0.0 <2.0.0",
        "minManagerVersion": "1.0.0"
      },
      "updateTime": 1797418650000
    }
  ]
}
```

该接口返回插件摘要，不包含安装包下载地址；下载信息通过第 13 节接口获取。

## 11. 查询插件详情

```http
GET /plugins/{name}
```

无需登录。`name` 为插件包名，例如 `demo-plugin`，不是数字插件 ID。

返回普通成功响应，`result` 包含第 10 节插件摘要的全部字段，额外包含：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| repositoryUrl | string / null | 源码仓库地址 |
| createTime | integer / null | 插件创建时间 |
| versions | array | 已审核版本摘要，按语义化版本号从高到低排列 |

`versions` 中每项的结构见第 12 节。插件非公开、未上架或没有已审核版本时不可通过此详情接口展示。

## 12. 查询已审核版本列表

```http
GET /plugins/{name}/versions
```

无需登录。`name` 为插件包名。返回该插件的已审核版本，按版本号从高到低排列；此接口不接收分页或客户端兼容筛选参数。

```json
{
  "code": 200000,
  "message": "success",
  "result": {
    "name": "demo-plugin",
    "items": [
      {
        "version": "1.0.0",
        "description": "按驳回意见修改",
        "compatibility": {
          "dsh": ">=1.0.0 <2.0.0",
          "minManagerVersion": "1.0.0"
        },
        "publishedAt": 1797419191000
      }
    ]
  }
}
```

注意：这里版本数组是 **`result.items`**，不是分页列表的 `result` 数组。

| 版本摘要字段 | 类型 | 说明 |
| --- | --- | --- |
| version | string | 版本号 |
| description | string / null | 版本说明，对应提交时的 `releaseNotes`，不是插件整体描述 |
| compatibility | object | 此版本的兼容要求 |
| publishedAt | integer / null | 发布时间；当前实现未记录发布时间时使用版本创建时间 |

## 13. 查询指定版本的安装信息

```http
GET /plugins/{name}/versions/{version}
```

无需登录。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| name | Path | string | 是 | 插件包名 |
| version | Path | string | 是 | 已审核的具体版本号，例如 `1.0.0` |

```json
{
  "code": 200000,
  "message": "success",
  "result": {
    "name": "demo-plugin",
    "displayName": "示例插件",
    "version": "1.0.0",
    "description": "按驳回意见修改",
    "compatibility": {
      "dsh": ">=1.0.0 <2.0.0",
      "minManagerVersion": "1.0.0"
    },
    "publishedAt": 1797419191000,
    "artifact": {
      "url": "https://www.eda.cn/data/common/demo-plugin-1.0.0-fixed.zip",
      "sha512": "<128位十六进制SHA-512摘要>",
      "size": 373
    },
    "manifest": {
      "name": "demo-plugin",
      "version": "1.0.0",
      "main": "index.js",
      "engines": {
        "dsh": ">=1.0.0 <2.0.0"
      }
    }
  }
}
```

前端或插件管理器通过 `result.artifact.url` 下载 ZIP，可使用 `sha512`、`size` 核对下载文件。此接口返回安装信息 JSON，不直接返回 ZIP 文件流，也不执行安装动作。

该接口仅查询指定的已审核版本，不自动判断当前客户端兼容性；客户端可先使用带兼容条件的插件列表或根据返回的 `compatibility` 判断。

## 14. 前端调用流程

### 14.1 首次提交或提交新版本

1. 获取登录 Token。
2. 调用 `POST /uploads`，表单传 `file`。
3. 保存上传响应的 `result.id`。
4. 调用 `POST /submissions`，传 `uploadId`、插件信息和 `manifest` 等参数。
5. 保存申请响应的 `result.id`，通过申请列表或详情展示审核状态。
6. 审核通过后，通过市场列表、详情和版本接口展示；通过安装信息接口获取下载地址。

### 14.2 被驳回后修改并重新提交

1. 查询原申请详情，读取 `rejectionReason` 和 `reviews`。
2. 上传修改后的 ZIP，取得新的上传记录 ID；包名和版本保持不变。
3. 调用 `POST /submissions/{原申请ID}/resubmit`，传新 `uploadId` 与本次 `releaseNotes`。
4. 沿用原申请 ID 查询后续审核结果。

### 14.3 对接时需区分的字段

| 场景 | 字段 |
| --- | --- |
| 上传接口返回的记录 ID | `result.id` → 提交时的 `uploadId` |
| 申请对象的记录 ID | `result.id` → 申请详情与重新提交路径中的 `{id}` |
| 申请对象的插件包名 | `pluginName` |
| 市场插件对象的插件包名 | `name` |
| 提交时的版本说明 | `releaseNotes` |
| 版本列表、安装信息中的版本说明 | `description` |
| 三个分页接口：上传历史、申请列表、市场列表 | 数组位于 `result` |
| 已审核版本列表 | 数组位于 `result.items` |
| 插件详情中的版本列表 | 数组位于 `result.versions` |

原普通上传接口 `POST /api/file/operation/persistence/file` 仅返回文件地址；插件上传应使用 `POST /api/plugin/uploads`，否则不会生成供申请引用的插件上传记录。内部文件服务的 `/upload/common` 不是前端此次应改用的插件上传入口。

## 15. 常见失败消息

| message | 说明 |
| --- | --- |
| 请登录！ | 未获取到有效登录用户 |
| 插件为空 | 上传文件为空 |
| 插件上传失败 | 文件服务没有返回有效路径 |
| 上传记录不存在 | 上传 ID 不存在或不属于当前用户 |
| 无效的插件版本 | 提交的版本号格式不符合规则 |
| 该插件名称已被使用 | 同名插件属于其他用户 |
| 该版本正在审核，请勿重复提交 | 同版本处于待审核状态 |
| 该版本已发布，请提交新版本 | 同版本已通过审核 |
| 插件名称或版本与安装包不一致 | 实际 ZIP 中的包名、版本与本次申请不一致 |
| 插件文件摘要与上传记录不一致 | 读取到的文件与上传记录摘要不一致 |
| 无效的插件 ZIP 安装包 | ZIP 或其中的 manifest、入口文件等未通过解析检查 |
| 读取插件文件失败，请稍后重试 | 服务端不能正常读取上传文件 |
| DSH 兼容范围与安装包不一致 | 请求中的 `compatibility.dsh` 与包内 `engines.dsh` 不一致 |
| 提交记录不存在 | 申请不存在或不属于当前用户 |
| 审核申请状态不正确 | 重新提交时申请不是已驳回状态 |
| 该版本不存在或已经发布 | 重新提交关联版本不存在或已发布 |
| 插件不存在 | 插件不存在，或不符合公开展示条件 |
| 插件版本不存在 | 指定版本没有可供安装的已审核记录 |

实际消息以服务端返回为准；不要依赖所有错误都返回同一个业务码。

## 16. 已验证范围

测试环境已完成一轮真实 HTTP 联调：上传、未提交时的上传历史、提交、申请列表和详情、管理端驳回、重新提交、管理端通过、市场列表和详情、DSH 与插件管理器兼容筛选、版本列表、安装信息以及实际文件下载。

还验证了待审核重复提交拦截、已发布版本重复提交拦截、实际安装包名称不一致拦截，以及重新提交后申请 ID 不变、驳回与通过历史保留、新包摘要和大小一致。

本轮测试包名为 `local-plugin-selftest-20261216185727770`，申请 ID 为 `1`，重新提交的上传 ID 为 `2`；这些是测试数据，不应作为前端固定参数。
