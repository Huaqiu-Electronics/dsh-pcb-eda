# 3D Printing & CNC Order Placement: Entrypoints & UI Architecture

This specification maps the incoming **3D Printing** (`/openapi/hq3dp`) and **CNC Machining** (`/openapi/hqcnc`) APIs onto the existing **Huaqiu Zhihui (`dsh-pcb-eda` / `deepseek-harness`)** workbench patterns established for PCB and PCBA ordering.

---

**Related:** [Production UI architecture & implementation map](hq_3d_cnc_architecture.md)

---

## 1. Where the Entrypoints Should Live (Simplified)

To avoid crowding the `Manufacture (Fab)` tab and keep `Orders` focused strictly on order history, **the `Mech` tab serves as the single primary entrypoint**:

| Surface | Role | Change |
| :--- | :--- | :--- |
| **1. `Mech` Tab Toolbar** *(Primary Entrypoint)* | Action | Place **`Place 3D printing order`** and **`Place CNC order`** directly beside `Open in SolidCraft ↗`. The CAD file is already selected and previewed here. |
| **2. `Manufacture` (`Fab`) Hub** *(Subtle Link Only)* | Discovery | Keep the PCB / PCBA layout clean. Add a single, compact 1-line link strip below electronics (`Mechanical parts detected → Open Mech tab`) instead of duplicating two big order cards. |
| **3. `Orders` Tab** *(History Only)* | Tracking | Add only the **`CNC`** filter chip next to `3D printing`. **No** `+ New Order` entrypoints. |

---

## 2. End-to-End Workbench Flow

Matches the exact **prepare → send → open built-in browser** scope used by PCB and PCBA:

1. **Upload & Parse (`upload/remoteFile` → `file/updateParseFile`)**
   - Always pass `fileBizType: "cust_3D_model"`.
   - Implement automatic retry (3–4 attempts, ~5s backoff) for transient `100008` parse failures while keeping the same `fileId`.
   - Lock `productWidth`, `productLength`, `productHeight`, `productVolume`, and `productSurfaceArea` from the parse response.
2. **Dynamic Option Hydration**
   - **3D Printing (`/hq3dp`)**: `queryListMaterialType` → `queryListMaterial` (with `colorList`) → `queryListByMaterialId` (process option tree).
   - **CNC (`/hqcnc`)**: `getCfgSelect` (`roughnessList`, `toleranceList`, `threadList`) + `queryListMaterialType` → `queryListMaterial` → `queryListByMaterialId`.
3. **Create Temporary Record (`tempRecord/saveOrUpdate`)**
   - Set `bizType: "quoteInitData"` and a unique `outSerialNo` (≤ 64 chars).
   - Serialize all IDs as **String** and `JSON.stringify()` `paramJson` **once**.
4. **Open Official Quote Page in Built-in Browser Tab**
   - **3D Printing**: `https://www.hq3dp.cn/quote?token={token}&initDataId={initDataId}`
   - **CNC**: `https://www.hqcncx.cn/quote?token={token}&initDataId={initDataId}`

---

## 3. UI & API Contract Notes

* **Single Configurator Component (Production UI)**: Both 3D Printing and CNC share the same docked tab layout (Header → Step 1 Geometry → Step 2 Material → Step 3/4 Post-Processing → **Order Summary & Action**), conditionally rendering **Color** (3D) or **Roughness/Tolerance** (CNC). Developer diagnostics (`paramJson` preview, raw IDs, contract checklists) are excluded from the user-facing UI.

* **File Extension Guardrail**: If a user opens a `.stl` file in CNC mode, prompt them to switch to a `.step`/`.stp` model or switch mode to 3D Printing.

* **Response Verification**: Always check `responseCode === "0"` before consuming `responseData`, not just HTTP 200.
