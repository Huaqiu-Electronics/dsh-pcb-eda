# 华秋 3D 打印 / CNC OpenAPI 接入文档

本文面向调用方，说明如何接入本项目封装的华秋 3D 打印与 CNC 接口。

调用方只需要请求本项目的 HTTP 接口，不需要自行处理华秋的 `appId`、毫秒时间戳和 MD5 签名；签名、请求转发和上游响应解析由服务端完成。

## 1. 接入概览

### 1.1 服务地址

生产环境服务地址为：

```text
https://www.eda.cn/
```

以下示例均使用该域名；接入其他环境时，将域名替换为实际服务地址。

### 1.2 接口前缀

| 业务 | 本地接口前缀 | 接口数量 |
| --- | --- | ---: |
| 华秋 3D 打印 | `/openapi/hq3dp` | 6 |
| 华秋 CNC | `/openapi/hqcnc` | 7 |

### 1.3 请求方式

所有接口均为：

```text
POST
Content-Type: application/json;charset=UTF-8
```

请求参数放在 JSON Body 中，不需要在 URL 上传递 `appId`、`timestamp`、`signature`。

通用调用示例：

```bash
curl -X POST 'https://www.eda.cn/openapi/hq3dp/cfg/materialType/queryListMaterialType' \
  -H 'Content-Type: application/json;charset=UTF-8' \
  --data-binary '{"outUserNo":"6388241"}'
```

## 2. 通用约定

### 2.1 响应格式

接口保留华秋上游响应结构：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": {}
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `responseCode` | String | `"0"` 表示成功，其他值表示失败 |
| `responseInfo` | String/null | 上游响应信息 |
| `errorMessage` | String/null | 上游错误信息；同时兼容上游的 `error_message` |
| `responseData` | 任意类型/null | 业务数据，结构随接口变化 |

调用方必须先判断：

```text
responseCode == "0"
```

上游非 `0` 响应会按原业务码返回，不要只根据 HTTP 200 判断成功。

### 2.2 ID 字段

`fileId`、`materialId`、`materialTypeCode`、`processId`、各类选项 ID 等均按 **String** 处理，避免长整型在 JavaScript 或其他语言中丢失精度。

### 2.3 outUserNo

`outUserNo` 是第三方客户编码，所有接口都需要传递，长度不能超过 64。

建议全流程统一使用数字字符串，例如：

```json
{"outUserNo":"6388241"}
```

尤其是临时记录接口，上游会将该值按数字用户 ID 解析；传入非数字字符串可能返回 `101000` 参数错误。

### 2.4 模型文件地址

`sourceFileUrl` 必须是华秋服务器可以访问的公网下载地址，并且直接返回原始模型文件字节：

- 不要传文件下载页面、预览页面或 HTML 地址。
- 尽量避免需要登录、Cookie 或多次跳转的地址。
- 建议上传后核对返回的 `fileSize` 是否等于本地文件大小。
- 3D 测试可使用 `.stl` 或 `.step`；CNC 测试使用 `.step/.stp`。

## 3. 接口清单

### 3.1 3D 打印

| 顺序 | 接口 | 本地路径 |
| ---: | --- | --- |
| 1 | 上传模型文件 | `POST /openapi/hq3dp/upload/remoteFile` |
| 2 | 文件解析 | `POST /openapi/hq3dp/file/updateParseFile` |
| 3 | 查询材料类型列表 | `POST /openapi/hq3dp/cfg/materialType/queryListMaterialType` |
| 4 | 查询材料列表 | `POST /openapi/hq3dp/cfg/materialType/queryListMaterial` |
| 5 | 材料 ID 查询工艺 | `POST /openapi/hq3dp/cfg/process/queryListByMaterialId` |
| 6 | 创建或更新临时记录 | `POST /openapi/hq3dp/tempRecord/saveOrUpdate` |

### 3.2 CNC

| 顺序 | 接口 | 本地路径 |
| ---: | --- | --- |
| 1 | 上传模型文件 | `POST /openapi/hqcnc/upload/remoteFile` |
| 2 | 文件解析 | `POST /openapi/hqcnc/file/updateParseFile` |
| 3 | 获取粗糙度/公差/螺纹配置 | `POST /openapi/hqcnc/cfg/getCfgSelect` |
| 4 | 查询材料类型列表 | `POST /openapi/hqcnc/cfg/materialType/queryListMaterialType` |
| 5 | 查询材料列表 | `POST /openapi/hqcnc/cfg/materialType/queryListMaterial` |
| 6 | 材料 ID 查询工艺 | `POST /openapi/hqcnc/cfg/process/queryListByMaterialId` |
| 7 | 创建或更新临时记录 | `POST /openapi/hqcnc/tempRecord/saveOrUpdate` |

## 4. 接口明细

以下路径以 3D 为例时，CNC 调用方只需将 `/openapi/hq3dp` 替换为 `/openapi/hqcnc`；CNC 独有的 `getCfgSelect` 单独说明。

### 4.1 上传模型文件

```text
POST /openapi/hq3dp/upload/remoteFile
POST /openapi/hqcnc/upload/remoteFile
```

请求参数：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `outUserNo` | String | 是 | 第三方客户编码 |
| `sourceFileUrl` | String | 是 | 公网原始模型下载地址 |
| `fileName` | String | 是 | 原始文件名，需带正确扩展名 |
| `fileBizType` | String | 是 | 3D 模型固定使用 `cust_3D_model` |

请求示例：

```json
{
  "outUserNo": "6388241",
  "sourceFileUrl": "https://example.com/models/complex_hierarchy.stl",
  "fileName": "complex_hierarchy.stl",
  "fileBizType": "cust_3D_model"
}
```

成功响应示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": {
    "fileId": "FILE_ID",
    "fileName": "STORED_FILE_NAME.stl",
    "fileSize": "29941098",
    "fileUrl": "https://example.com/STORED_FILE_NAME.stl",
    "originalFileName": "complex_hierarchy.stl"
  }
}
```

后续文件解析和临时记录需要使用 `responseData.fileId`。

> **报价页联调注意**：通过 OpenAPI `upload/remoteFile` 创建的文件可以被 OpenAPI 解析，但官方报价页（`/quote?initDataId=…`）会用网站登录 token 调用客户接口 `file/updateParse?fileId=…`，此时会返回 `100008 无权访问此文件！`。报价页随后会清空几何并回退为 `quoteType=2` 人工报价。生产实现应使用同一登录 token 通过网站客户接口 `/hq3dp/customer/upload/file`（CNC 为 `/hqcnc/customer/upload/file`，额外传 `bizModuleType=2`）上传模型，再用返回的 `fileId` 完成解析、临时记录和报价页跳转。`paramJson.itemProduct` 的五个几何字段已足够，不需要 `productWeight` / `productVolumeWeight`。

### 4.2 文件解析

```text
POST /openapi/hq3dp/file/updateParseFile
POST /openapi/hqcnc/file/updateParseFile
```

请求参数：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `outUserNo` | String | 是 | 第三方客户编码 |
| `fileId` | String | 是 | 上传接口返回的文件 ID |

请求示例：

```json
{
  "outUserNo": "6388241",
  "fileId": "FILE_ID"
}
```

成功响应示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": {
    "fileId": "FILE_ID",
    "fileName": "complex_hierarchy.step",
    "productHeight": "1.74",
    "productLength": "10.06",
    "productSurfaceArea": "311.52",
    "productVolume": "22.09",
    "productWidth": "8"
  }
}
```

临时记录中的长宽高、体积、表面积应使用该接口的真实返回值：

- `productWidth`：宽
- `productLength`：长
- `productHeight`：高
- `productVolume`：体积
- `productSurfaceArea`：表面积

该接口偶发返回 `100008 接口请求失败`，建议间隔数秒重试，重试时沿用同一个 `fileId`。

### 4.3 获取 CNC 选项配置

仅 CNC 提供：

```text
POST /openapi/hqcnc/cfg/getCfgSelect
```

请求参数：

```json
{"outUserNo":"6388241"}
```

成功响应示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": {
    "roughnessList": [
      {
        "defaultFlag": 1,
        "roughnessCode": "RA32",
        "roughnessId": "1312151793102225495",
        "roughnessValue": "Ra3.2",
        "sort": 0
      }
    ],
    "threadList": [],
    "toleranceList": [
      {
        "coefficient": "1",
        "defaultFlag": 1,
        "sort": 0,
        "toleranceCode": "20",
        "toleranceId": "1310777603379953691",
        "toleranceValue": "GB/T 1804-2000 M级"
      }
    ]
  }
}
```

临时记录中使用：

- 粗糙度：`roughnessId`
- 公差：`toleranceId`
- 螺纹：`threadList` 中的选项按业务需要使用

`defaultFlag=1` 表示默认项；没有默认项时由调用方选择。

### 4.4 查询材料类型列表

```text
POST /openapi/hq3dp/cfg/materialType/queryListMaterialType
POST /openapi/hqcnc/cfg/materialType/queryListMaterialType
```

请求示例：

```json
{"outUserNo":"6388241"}
```

成功响应示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": [
    {
      "bizModuleType": 2,
      "id": "1310533117534011395",
      "isEnabled": 1,
      "materialTypeCode": "LHJ",
      "materialTypeName": "铝合金",
      "description": null,
      "sort": 0
    }
  ]
}
```

后续查询材料列表使用 `materialTypeCode`，不要手工猜测编码。

### 4.5 查询材料列表

```text
POST /openapi/hq3dp/cfg/materialType/queryListMaterial
POST /openapi/hqcnc/cfg/materialType/queryListMaterial
```

请求参数：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `outUserNo` | String | 是 | 第三方客户编码 |
| `materialTypeCode` | String | 是 | 材料类型接口返回的真实编码 |

请求示例：

```json
{
  "outUserNo": "6388241",
  "materialTypeCode": "LHJ"
}
```

成功响应示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": [
    {
      "materialCode": "AL6061",
      "materialId": "1310661609361768490",
      "materialName": "铝合金6061",
      "recommendFlag": 0,
      "sort": 1,
      "colorList": []
    }
  ]
}
```

重点字段：

| 字段 | 说明 |
| --- | --- |
| `materialId` | 查询工艺和临时记录所需材料 ID |
| `materialName` | 临时记录中的材料名称 |
| `colorList` | 颜色列表；3D 材料通常需要选择颜色 |

颜色节点结构：

```json
{
  "id": "MATERIAL_COLOR_ID",
  "materialColor": "白色"
}
```

3D 临时记录通常需要同时传 `materialColorId` 和 `materialColor`。

### 4.6 材料 ID 查询工艺

```text
POST /openapi/hq3dp/cfg/process/queryListByMaterialId
POST /openapi/hqcnc/cfg/process/queryListByMaterialId
```

请求示例：

```json
{
  "outUserNo": "6388241",
  "materialId": "1310661609361768490"
}
```

成功响应的结构示例：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": [
    {
      "processCategoryCode": "2",
      "processCategoryName": "种类2",
      "processCode": "PUYJYX",
      "processDescription": "工艺说明",
      "processId": "1310660981759672368",
      "processName": "普通阳极氧化",
      "processSort": 3,
      "processVersion": 10,
      "tips": "",
      "options": [
        {
          "id": "OPTION_ID",
          "optionType": 1,
          "parentId": "0",
          "processId": "1310660981759672368",
          "propertyTypeCode": "1",
          "propertyTypeName": "颜色",
          "propertyValueCode": "",
          "propertyValueName": "",
          "children": []
        }
      ]
    }
  ]
}
```

`options` 是树形结构，子节点位于 `children`。选项节点可能包含：

- `id`：选项或属性 ID
- `optionType`：节点类型
- `parentId`：父节点 ID
- `propertyTypeName`：属性类型名称
- `propertyValueName`：属性值名称
- `children`：下级选项

调用方应根据实际选项树选择工艺参数。没有可选项的工艺，`options` 可能为空数组。

### 4.7 创建或更新临时记录

```text
POST /openapi/hq3dp/tempRecord/saveOrUpdate
POST /openapi/hqcnc/tempRecord/saveOrUpdate
```

请求参数：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `outUserNo` | String | 是 | 第三方客户编码，建议使用数字字符串 |
| `bizType` | String | 是 | 报价初始化固定使用 `quoteInitData` |
| `outSerialNo` | String | 是 | 第三方流水号，长度不超过 64，建议全局唯一 |
| `paramJson` | String | 是 | 报价初始化参数，必须是合法 JSON 字符串 |

注意：`paramJson` 是 **JSON 字符串**，不是 JSON 对象。服务端只做合法性校验并原样透传，调用方不要重复序列化多次。

请求结构示例：

```json
{
  "outUserNo": "6388241",
  "bizType": "quoteInitData",
  "outSerialNo": "ORDER_20261221_0001",
  "paramJson": "{\"itemList\":[]}"
}
```

成功响应：

```json
{
  "responseCode": "0",
  "responseInfo": null,
  "errorMessage": null,
  "responseData": "1318654715575148589"
}
```

`responseData` 就是报价页所需的 `initDataId`。

## 5. paramJson 组装

以下说明补充自华秋官方临时记录文档：

- 3D：<https://api.hq3dp.cn/doc/hq3dp-temp-record.html>
- CNC：<https://api.hqcncx.cn/doc/hqcnc-temp-record.html>

当 `bizType=quoteInitData` 时，`paramJson` 用于传递报价页初始化数据。以下示例展示 `paramJson` 字符串内部的 JSON 结构；实际请求时，需要将它序列化成字符串后放入 `paramJson` 字段。

所有 ID、尺寸和工艺数据都应来自前序接口的实时响应，不要将示例 ID 当作固定配置。

### 5.1 字段说明

商品列表 `itemList`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `itemList` | Array | 购买的商品列表 |
| `productName` | String | 模型文件名称 |
| `quantity` | Number | 商品对应的数量 |
| `productFileId` | String | 模型文件 ID，使用上传接口返回的 `fileId` |
| `itemProduct` | Object | 商品对应的材料、尺寸和工艺配置 |

`itemProduct`：

| 字段 | 适用业务 | 说明 |
| --- | --- | --- |
| `materialTypeCode` | 3D/CNC | 材料类型编码 |
| `materialId` | 3D/CNC | 材料 ID |
| `materialName` | 3D/CNC | 材料名称 |
| `materialColorId` | 3D | 材料所选择的颜色 ID |
| `materialColor` | 3D | 材料颜色 |
| `toleranceId` | CNC | 公差 ID |
| `roughnessId` | CNC | 粗糙度 ID |
| `productWidth` | 3D/CNC | 模型宽度 |
| `productLength` | 3D/CNC | 模型长度 |
| `productHeight` | 3D/CNC | 模型高度 |
| `productVolume` | 3D/CNC | 模型体积 |
| `productSurfaceArea` | 3D/CNC | 模型表面积 |
| `itemProductParamList` | 3D/CNC | 工艺表面处理参数 |

`itemProductParamList` 中的每个元素：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `processId` | String | 工艺 ID |
| `processPropertyId` | String | 工艺属性 ID；官方示例中也出现传 `"0"` 的用法 |
| `value` | String | 工艺属性值，官方说明为“输入项或文件 ID” |

一个商品可以根据实际工艺选择包含多条工艺参数；`processId` 相同的记录也可以出现多条，用于表达该工艺下的不同属性选择。

### 5.2 3D 打印示例

```json
{
  "itemList": [
    {
      "productName": "complex_hierarchy.stl",
      "quantity": 1,
      "productFileId": "FILE_ID",
      "itemProduct": {
        "materialTypeCode": "sz",
        "materialColorId": "MATERIAL_COLOR_ID",
        "materialColor": "白色",
        "materialId": "MATERIAL_ID",
        "materialName": "HQ 9660",
        "productWidth": "8",
        "productLength": "10.06",
        "productHeight": "1.74",
        "productVolume": "22.09",
        "productSurfaceArea": "311.48",
        "itemProductParamList": [
          {
            "processId": "PROCESS_ID_WITHOUT_PROPERTY",
            "processPropertyId": "0",
            "value": ""
          },
          {
            "processId": "PROCESS_ID",
            "processPropertyId": "PROCESS_PROPERTY_ID",
            "value": ""
          }
        ]
      }
    }
  ]
}
```

其中 `materialColorId` 和 `materialColor` 分别表示材料所选择的颜色 ID 和颜色名称，应与材料列表接口返回的 `colorList` 选项对应。

### 5.3 CNC 示例

```json
{
  "itemList": [
    {
      "productName": "complex_hierarchy.step",
      "quantity": 1,
      "productFileId": "FILE_ID",
      "itemProduct": {
        "materialTypeCode": "LHJ",
        "toleranceId": "TOLERANCE_ID",
        "roughnessId": "ROUGHNESS_ID",
        "materialId": "MATERIAL_ID",
        "materialName": "铝合金6061",
        "productWidth": "8",
        "productLength": "10.06",
        "productHeight": "1.74",
        "productVolume": "22.09",
        "productSurfaceArea": "311.52",
        "itemProductParamList": [
          {
            "processId": "PROCESS_ID_WITHOUT_PROPERTY",
            "processPropertyId": "0",
            "value": ""
          },
          {
            "processId": "PROCESS_ID",
            "processPropertyId": "PROCESS_PROPERTY_ID",
            "value": ""
          }
        ]
      }
    }
  ]
}
```

其中 `toleranceId` 和 `roughnessId` 分别表示公差 ID 和粗糙度 ID，应使用 CNC `getCfgSelect` 接口返回的真实选项。

### 5.4 字段来源与补充说明

字段来源：

| 字段 | 来源 |
| --- | --- |
| `productFileId` | 上传接口返回的 `fileId` |
| `materialTypeCode` | 材料类型接口 |
| `materialId`、`materialName`、`materialColorId`、`materialColor` | 材料列表接口 |
| `toleranceId`、`roughnessId` | CNC `getCfgSelect` 接口 |
| `productWidth/productLength/productHeight` | 文件解析接口 |
| `productVolume/productSurfaceArea` | 文件解析接口 |
| `processId/processPropertyId` | 材料工艺接口返回的工艺与选项树 |
| `value` | 按工艺选项要求填写的输入值或文件 ID；无值时按官方示例使用空字符串 |

如果所选工艺没有任何选项，`itemProductParamList` 可以为空数组：

```json
"itemProductParamList": []
```

官方请求示例的 `paramJson` 顶层还出现了 `cTime`、`uTime` 两个时间字段，但官方的属性说明示例没有展开这两个字段。本项目 3D/CNC 联调时未传这两个字段，临时记录也能创建成功；如上游后续明确要求，可按其示例使用 `yyyy-MM-dd HH:mm:ss` 格式传递。

## 6. 完整调用流程

### 6.1 3D 打印

```text
上传模型
  → 文件解析
  → 查询材料类型
  → 查询材料列表（选择材料与颜色）
  → 材料 ID 查询工艺
  → 创建临时记录
  → 拼接报价页 URL
```

报价页：

```text
https://www.hq3dp.cn/quote?token={token}&initDataId={initDataId}
```

### 6.2 CNC

```text
上传模型
  → 文件解析
  → 获取粗糙度/公差/螺纹配置
  → 查询材料类型
  → 查询材料列表
  → 材料 ID 查询工艺
  → 创建临时记录
  → 拼接报价页 URL
```

报价页：

```text
https://www.hqcncx.cn/quote?token={token}&initDataId={initDataId}
```

临时记录接口只返回 `initDataId`，不会返回报价页 `token`。`token` 需要由接入方的登录态或现有业务逻辑提供。

## 7. 错误处理与联调建议

### 7.1 常见响应码

| 响应码 | 场景 | 建议 |
| --- | --- | --- |
| `0` | 成功 | 继续处理 `responseData` |
| `40000` | 本地参数校验失败 | 检查必填字段、长度及 `paramJson` 是否为合法 JSON |
| `101000` | 上游参数错误 | 按 `errorMessage` 检查具体字段 |
| `100008` | 上游接口请求失败或 IP 白名单问题 | 查看 `errorMessage`；解析接口可间隔数秒重试 |
| `105006` | 请求签名错误 | 正常通过本地接口调用不会出现；直连上游时检查签名 Body 是否完全一致 |

### 7.2 推荐重试策略

文件解析接口已观察到偶发 `100008 接口请求失败`，建议：

- 最多重试 3～4 次；
- 每次间隔约 5 秒；
- 使用原 `fileId` 重试；
- 重试后仍失败，则记录上游完整响应并终止当前流程。

### 7.3 联调检查清单

- [ ] 3D 与 CNC 使用各自的接口前缀，没有混用。
- [ ] `outUserNo` 全流程一致，临时记录使用数字字符串。
- [ ] `sourceFileUrl` 能直接下载原始模型，返回 `fileSize` 与源文件一致。
- [ ] 材料类型编码来自 `queryListMaterialType` 的真实返回。
- [ ] 材料 ID、颜色、粗糙度、公差和工艺 ID 均来自实时接口。
- [ ] 长宽高、体积、表面积来自文件解析接口。
- [ ] `paramJson` 是合法 JSON 字符串，而非对象。
- [ ] 先判断 `responseCode == "0"`，再读取 `responseData`。
- [ ] 报价页使用正确的 3D/CNC 域名及最新 `initDataId`。
