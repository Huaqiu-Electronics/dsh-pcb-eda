# DSH user feedback

`@huaqiu/dsh-feedback` opens **Help & feedback** from the personal account menu.
The dialog contains **Submit feedback** and **Feedback history**, plus two agent tools:

- `prepare_user_feedback`: creates a draft and renders an editable confirmation
  card. It does not submit anything.
- `show_my_feedback`: renders the signed-in user's feedback list card.

The same editor is used for manual feedback and conversation cards. Users sign
in to Fider independently using email verification. For first-time users, the email prefix before @ is used automatically as the nickname. Submission requires an explicit button click.
Only the successful receipt is sent back to the conversation, when a session
prompt channel is available. Email, codes and upstream cookies are never tool
arguments or tool results.

## Configuration and boundaries

The default service origin is `https://feedback.eda.cn`. Set the plugin row's
`config.baseUrl`, or `HUAQIU_FEEDBACK_URL`, to use another Fider origin. Only
HTTPS is accepted except HTTP loopback origins for local tests. Redirects are
not followed. The browser uses same-origin `/api/v1/huaqiu/feedback/*` routes;
the Host calls Fider's existing email sign-in and post APIs.

The interface is rendered by the plugin and does not require an iframe policy
change in Fider. It uses the current Fider contracts:

- `POST /_api/signin`, `/_api/signin/newuser`, `/_api/signin/verify`,
  `/_api/signin/resend`.
- `GET /_api/notifications/unread/total` to validate the authenticated session.
- `POST /api/v1/posts`, including image attachments and DSH product source.
- `GET /api/v1/posts?myposts=true&view=all&limit=...` for the user's list,
  statuses, descriptions and official responses.

Each browser receives a random HttpOnly, SameSite=Strict local session handle.
The upstream auth cookie stays in Host memory, partitioned by that handle.
Drafts are capability-addressed and bound to the first browser opening them.
Both session and draft stores expire after 24 hours of inactivity and are
bounded. Plugin disposal or Host restart clears them, requiring sign-in again.
No credentials or drafts are written into the package directory or logs.
The plugin is intended for the authenticated, per-user DSH Host; it does not
add a separate multi-user identity layer to a shared anonymous Host.

## Confirmation, failures and attachments

The server validates explicit confirmation, title length (Fider's 100 UTF-8
byte limit), description and images. The editor provides separate title and content fields. Title length follows
Fider’s 100 UTF-8 byte limit; content has no additional character limit imposed by this plugin. The API retains image
validation (three images, 5 MB each), and the dialog supports selecting, pasting and dropping images. Markdown content is optional; only the title is required. Images are uploaded with the post and appended by Fider to the content.
Files and logs are never collected automatically. General log/ZIP
uploads are not supported by Fider's current image upload contract.

Concurrent/repeated submissions of the same draft share a single request and
cached receipt. This is process-local protection, not backend idempotency.
Failed submissions return the concrete error and keep the draft editable for an
explicit retry. The plugin does not automatically retry failed requests or lock
the draft after a failure.

Feedback search is preceded by a protected-session probe because Fider's
public search otherwise ignores `myposts` when anonymous. Ordinary backend
moderation remains authoritative; successful submission is shown as pending
when `isApproved` is false. New comments, replies and status changes are not
automatically polled; the list refreshes whenever its tab is clicked and has a load-more control.

## Development

Run `pnpm --filter @huaqiu/dsh-feedback test`, `typecheck` and `build`.
Use `pnpm dev:workbench` to exercise the Web and Desktop product bundle's
feedback row. Use `pnpm dev:edge-headless` to exercise the plugin's own patch.
HQ Edge packages feedback for HQ EDA and KiCad from the published
`@huaqiu/dsh-plugin-release-manifest`. The Host imports the version resolver
from the cataloged `@huaqiu/dsh-huaqiu-about` package.


当前入口：个人中心菜单中的“帮助与反馈”，打开提交反馈 / 反馈历史弹窗。普通反馈仅填写问题描述，提交时需要独立邮箱验证。
产品来源沿用神策环境事实：hostShell=desktop 优先使用 hq_desktop_dsh；hostMode=false 或 hq-eda 使用 hq_dsh；kicad 使用 hq_kicad_dsh。Fider 管理端必须配置对应 sourceCode 的产品来源标签，提交按标签 ID 归类，不回退 other。


提交时由 Host 在正文末尾追加 两个换行及 DSH版本、插件集版本。宿主模式额外写入华秋版本或 KiCad版本；独立桌面写入桌面端版本；纯浏览器不写第三项。DSH 版本复用 About 插件的运行时解析器；插件集读取 HQ Edge activity 的已安装 setVersion，回退到当前 DSH_HOME/hq/builtin-plugins/current.json 的 pluginSetVersion，绝不使用远端更新清单。桌面端读取桌面主进程传入的 DSH_CLIENT_VERSION；宿主读取 /api/v1/host/info 的 identity.version。缺失值显示“未知”，不阻止反馈。独立 Web / Desktop 没有 HQ Edge 安装记录时，使用产品包反馈行传入的 pluginSetVersion。该配置在产品包构建时从 canonical release-manifest/plugins-release-manifest.json 的 pluginSetVersion 自动盖章，不使用 npm 包 version，也不读取远端更新版本。用户编辑区保持原文，重试不会重复追加版本。


普通手动反馈使用 POST /api/v1/huaqiu/feedback/posts 一次请求直接提交，不创建可见草稿或取消操作。提交按钮 loading 并禁用，内存锁阻止并发点击。Desktop 会过滤 Set-Cookie，因此请求附加每标签页随机 transport handle（保存在 sessionStorage）；Host 将其映射到独立反馈身份，Fider 凭证仍只保留在 Host 内存。浏览器已有 HttpOnly Cookie 时优先使用 Cookie。

Opening the feedback editor reads the Host-owned sign-in state locally and does not probe Fider notifications. Email verification returns that same local state after Fider accepts the code. Feedback history retains its protected-session probe, and upstream APIs remain authoritative for expired credentials.
