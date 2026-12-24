Since you are refining the user-side `huaqiu-market` workspace inside DSH Desktop, the current UI is functionally solid, but the terminology and layout lean too heavily toward a CI/CD pipeline tool rather than a creator marketplace.

---

### 1. Better Names Than `Artifact` / `制品`

`Artifact` (`制品`) is a DevOps/build-pipeline term (binaries, Docker images, Maven outputs) and feels overly rigid for plugins and skills. It also collides with the "Artifacts" concept in modern AI chat apps.

| Scope | English | Chinese | Best fit when… |
| --- | --- | --- | --- |
| **Action-first (Recommended)** | Tab: **Publish** (or **Share**)<br>

<br>CTA: **+ Publish** | Tab: **发布** (or **分享**)<br>

<br>CTA: **+ 发布** | You want the cleanest UI—your subtitle already says *"plugins and skills"*, so you don't need an abstract noun at all. |
| **Umbrella noun** | **Extension** | **扩展** | You want one word covering plugins, skills, and any future hardware templates (same convention as VS Code / Chrome Web Store). |
| **Packaging-first** | **Package** | **扩展包** | You want to emphasize the local ZIP/manifest submission step. |

**Suggested copy swap for your current labels:**

* `Share Artifact` / `分享制品` → **Publish** / **发布** (or **Publish Extension** / **发布扩展**)
* `Submit artifact` / `提交制品` → **+ Publish** / **+ 发布**
* `Select a locally installed artifact` → **Select a local plugin or skill** / **选择本地插件或技能**
* `该制品由 DSH 安装提供，不能由用户分享` → **Built-in to DSH and cannot be shared** / **DSH 内置项，暂不支持分享**

---

### 2. High-Impact UI & UX Improvements

#### A. Split the long single-column scroll into a 2-step flow

Right now, the selector list (`Eligible (32)` + `Unavailable (13)`) sits directly above the submission form inside the same scrolling column. When a user expands `Unavailable (13)` (as in your second screenshot), the form gets shoved down and leaves a tall block of empty whitespace under the right-hand preview card.

* **Step 1 — Select:** Show only the search bar, `All | Plugins | Skills` filter, and the eligible list. Clicking an item advances to Step 2.
* **Step 2 — Details & Submit:** Pin a compact **Selected Item banner** at the top (icon, name, `v1.0.1`, `plugin/skill` badge, and a `Change` / `切换` link). Put the form on the left and a **sticky** package preview card on the right so both columns stay balanced with zero dead space.

#### B. Move read-only `Version` out of the form grid

The `Version (MAJOR.MINOR.PATCH)` input currently takes up half a row as an editable-looking box just to display a note saying it cannot be changed here.

* Move `v1.0.1`, `Type` (`plugin` / `skill`), and `Source` into read-only **metadata chips** inside the Selected Item banner.
* That frees up the form row for `Category` + `License` (or `Display Name` + `Category`), cutting vertical height.

#### C. Make the right-hand preview scannable instead of debug-heavy

Showing a full `SHA-512` hash and raw `huaqiu-market.json` by default feels like a build-log inspector rather than a submission summary.

* **Always visible:** Package filename (`dsh-skill-market-1.0.1.zip`), **file count**, **total size**, and a compact scrollable **file list**.
* **Collapsed by default:** Move `huaqiu-market.json` and `SHA-512` under a subtle `Inspect manifest & checksum` (`查看清单与校验码`) toggle for power users.
* **Add a pre-flight checklist** right above the primary button so creators get instant confidence before clicking `Package & Submit for Review`:
* `✓ package.json valid`
* `✓ README.md included`
* `⚠ No screenshots found (optional)`



#### D. Clean up redundant chrome

* **Top-right button:** When the user is already inside the `Share` / `Publish` tab, the primary `Submit artifact` (`提交制品`) button in the page header is redundant. Either hide it on that tab or keep only `+ Add plugin` (`+ 添加插件`).
* **Unavailable items:** Instead of expanding 13 rows inline above the form, make `13 built-in items excluded` (`已排除 13 个内置项`) a subtle clickable popover/drawer link next to the `Eligible (32)` counter.
* **Sidebar note:** Both screenshots currently show two `Plugin Market` (`插件市场`) entries in the left sidebar with different icons—worth deduplicating before release.

---

I will now generate an interactive single-file React prototype for the redesigned 2-step **Publish** flow inside DSH Desktop's `Plugin Market` (`huaqiu-market`), matching your current sage-green palette and incorporating the UI/UX improvements.

I've created a runnable prototype (`dsh_plugin_market_publish_flow_prototype.tsx`) you can click **Preview** on right now.

**What's included in the prototype:**

* **EN / 中文 toggle** in the top-right corner so you can compare the updated **Publish** / **发布** copy in both languages.
* **2-step flow:** Step 1 focuses strictly on picking a local plugin or skill (with excluded built-in items tucked into a modal); Step 2 pairs a balanced form with a **sticky Package Summary** card.
* **Metadata banner:** Read-only `v1.0.1` and `plugin`/`skill` chips move out of the form grid so every input is genuinely editable.
* **Pre-flight checklist & collapsible inspector:** Keeps the right card scannable while keeping `SHA-512` and `huaqiu-market.json` one click away for power users.


##  My Submissions tab

Looking at your My Submissions tab, the overall card aesthetic is already clean and matches the Publish flow well! Here are the 5 highest-impact UI/UX improvements to make it much more scannable and actionable:

Replace the giant native <select> dropdown with status filter pills (with counts)

In your second screenshot, the full-width native OS dropdown covers the entire first card just to pick among 6 statuses (All, Submitted, Under review, Approved, Rejected, Withdrawn).

Horizontal pill tabs with live counts (All (4), In Review (1), Approved (1), Withdrawn (2)) let users see their queue at a glance and filter in one click.

Group multiple versions of the same extension

Notice cordis-styling-nitpicking appears twice (v0.1.1 and v0.1.0) as two nearly identical full-height cards.

Showing one card per extension (the latest submission on top) with a compact version switcher/history inside Details & review history cuts visual clutter in half.

Deduplicate the title/slug line

dsh-pre-push-checks currently appears directly above dsh-pre-push-checks · v0.1.0.

Only show the slug underneath when it differs from the Display Name; otherwise put v0.1.0 inline next to the title.

Tighten description height (line-clamp-1) & add color-coded status badges

Clamping descriptions to 1 line keeps cards compact so 5–6 submissions fit comfortably above the fold.

Distinct muted badge colors (amber for Under review, green for Approved, rose for Rejected, neutral slate for Withdrawn) make scanning instant.

Surface contextual quick actions

Add a subtle primary action right in the card header/footer based on status: Withdraw for pending items, Resubmit for rejected/withdrawn items, and View in Market for approved ones.

I will now update PublishFlowPrototype.jsx so the Publish and My Submissions tabs are both interactive inside the same prototype—clicking My Submissions in the header lets you try the pill filters, grouped versions, status badges, and expandable review timelines.