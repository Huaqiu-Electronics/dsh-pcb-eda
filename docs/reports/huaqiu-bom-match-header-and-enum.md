# BOM 表头与采购状态枚举说明

本文档定义 BOM（物料清单）导出字段的标准英文标识符，以及采购状态 `ProcurementStatus` 的枚举值。

- 表头采用 **PascalCase** 命名，使用业界通用缩写（`PN`、`MPN`、`Qty`、`MOQ`、`SKU`），不含空格、标点或本地化字符。
- 这些标识符是 TypeScript、C++、C#、Java 中的合法标识符，也可直接作为 JSON 对象键使用。
- 中文标签仅保留在 UI 本地化层，不作为跨系统的列名，以保证导入导出与自动化采购流程的稳定性。

---

## 一、表头含义（Canonical CSV Headers）

| 中文表头 | 标准标识符 | 含义 / 说明 |
|--------|-----------|------------|
| 位号 | `Ref` | Reference designator，参考位号（EDA 术语） |
| 型号 | `PN` | Part number，设计指定的物料型号 |
| 封装 | `Footprint` | PCB 封装（KiCad 术语） |
| 原厂型号 | `MPN` | Manufacturer part number，原厂料号 |
| 每套用量 | `QtyPerAssembly` | Quantity per assembly，每套/每板用量 |
| 生产套数 | `AssemblyQty` | Number of assemblies，生产套数 |
| 需求数量 | `RequiredQty` | Required quantity，总需求数量 |
| 不装配 | `NotAssembled` | Boolean design flag. `true` means do not assemble (DNP). `false` means assemble. |
| 采购状态 | `ProcurementStatus` | Procurement status，采购状态（见第二节枚举） |
| 采购型号 | `PurchasePN` | Purchase part number，实际采购型号 |
| 制造商 | `Manufacturer` | 制造商 |
| 华秋料号 | `HQPN` | Huaqiu part number，华秋内部料号 |
| 供应商 | `Supplier` | 供应商 |
| 库存 | `StockQty` | Stock quantity，可用库存 |
| 起订量 | `MOQ` | Minimum order quantity，最小起订量 |
| 单价（元） | `UnitPriceCNY` | Unit price in CNY，单价（人民币） |
| 同型号合购数量（仅首行） | `ConsolidatedQty` | Consolidated purchase quantity，同型号合并采购数量 |
| 合购金额（元，仅首行） | `ConsolidatedAmountCNY` | Consolidated purchase amount，合并采购金额（人民币） |
| 待确认候选型号 | `CandidatePN` | Candidate part number，待确认的候选型号 |
| 询价时间 | `QuoteTimestamp` | Quote timestamp，询价时间（ISO 8601，机器可读） |
| 查询说明 | `SearchNotes` | Search notes，查询说明 |
| 需求描述 | `RequiredDescription` | Original requirement description，需求描述 |
| 匹配描述 | `MatchedDescription` | Description of matched component，匹配描述 |


### Huaqiu CSV integration

The Workbench download and the PCBA upload (`bomFile`) use the same 23 columns. Read the CSV as UTF-8 with a BOM, comma delimiters, double-quoted fields and CRLF line endings. Match by header name. `NotAssembled` is column 8, immediately after `RequiredQty` and before `ProcurementStatus`. Every row contains the literal `true` or `false` in lowercase.

- **`true`** — The design marks these references as DNP. Keep them in the BOM and exclude them from placement, purchasing, matching and pricing. `QtyPerAssembly` and `AssemblyQty` retain the design count and batch size. `RequiredQty` is `0`, `ProcurementStatus` is `Unquoted`, and purchase, candidate and price fields are empty. Apply the flag even if the coordinate file includes a matching reference.
- **`false`** — Assemble the listed references. `RequiredQty` equals `QtyPerAssembly × AssemblyQty`. Use the ordinary procurement workflow.
- **Legacy CSV** — If the header is absent, the assembly decision is unknown. A new export after a design refresh supplies the flag. The seven procurement enum values stay the same. Use `NotAssembled` to decide placement, since an assembled part can also be `Unquoted`.

The Workbench groups otherwise identical parts separately when their DNP flags differ. Each flag applies to every reference in the row.

### 命名说明

- **PascalCase**：兼容 C++、TypeScript、C#、Java 及常见序列化库。
- **PN / MPN / MOQ**：保留业界标准缩写。
- **Qty**：简洁通用，表示数量。
- **CNY**：ISO 4217 货币代码，明确币种，适合机器可读导出。
- **Timestamp**：表示机器可读的日期/时间值。
- **注意区分 `PN` 与 `MPN`**：`PN` 是设计指定的物料型号，`MPN` 是制造商的实际订货/型号编号；即使两者取值相同，也应同时保留。

---

## 二、采购状态枚举（ProcurementStatus）

枚举值采用 **PascalCase**，命名简洁无歧义，可在 TypeScript、C++、JSON、数据库 schema 中保持一致。

| 当前中文状态 | 枚举标识符 | 含义 |
|-------------|-----------|------|
| 未报价 | `Unquoted` | 尚未获取报价 |
| 已匹配 | `Matched` | 已匹配到采购型号 |
| 待确认 | `PendingConfirmation` | 候选型号待确认 |
| 已报价 | `Quoted` | 已收到报价 |
| 已采购 | `Purchased` | 采购已完成 |
| 无货 | `OutOfStock` | 无可用库存 |
| 无匹配 | `NoMatch` | 未找到合适型号 |

### TypeScript 定义

```typescript
export enum ProcurementStatus {
  Unquoted = "Unquoted",
  Matched = "Matched",
  PendingConfirmation = "PendingConfirmation",
  Quoted = "Quoted",
  Purchased = "Purchased",
  OutOfStock = "OutOfStock",
  NoMatch = "NoMatch",
}
```

### 命名与业务说明

- `Unquoted` 而非 `NotQuoted`。
- `Matched` 而非 `MatchSuccess`。
- `PendingConfirmation` 而非 `ToBeConfirmed`。
- `OutOfStock` 而非 `NoStock`。
- `NoMatch` 而非 `Unmatched`（后者可能被理解为"尚未进行匹配"）。
- **需区分 `Matched` 与 `Quoted`**：物料可能已在华秋目录中成功匹配，但尚未收到报价。
- 除非采购流程确实支持并会上报 `Purchased`、`OutOfStock` 等状态，否则不应引入这些枚举值。枚举应反映真实业务状态，而非假设状态。

---

## 三、示例 BOM（Sample BOM）

The first two rows show the same resistor with different assembly decisions. The last row shows a quoted part.

```csv
"Ref","PN","Footprint","MPN","QtyPerAssembly","AssemblyQty","RequiredQty","NotAssembled","ProcurementStatus","PurchasePN","Manufacturer","HQPN","Supplier","StockQty","MOQ","UnitPriceCNY","ConsolidatedQty","ConsolidatedAmountCNY","CandidatePN","QuoteTimestamp","SearchNotes","RequiredDescription","MatchedDescription"
"R1, R2","10k","R_0603","","2","5","10","false","Unquoted","","","","","","","","","","","","","10k resistor",""
"R3","10k","R_0603","","1","5","0","true","Unquoted","","","","","","","","","","","","","10k resistor",""
"U1","ESP32-PICO-D4","kicad_api_lib:ESP32-PICO-D4","ESP32-PICO-D4","1","5","5","false","Quoted","ESP32-PICO-D4","Espressif Systems","G4179848","HQ Chip","364","1","24.9969","5","124.9845","","2026-12-11T10:27:07.982Z","","Wi-Fi module","Wi-Fi module"
```
