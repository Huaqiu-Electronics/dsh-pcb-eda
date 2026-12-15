
Yes. I think this is the right minimal approach for the DSH desktop fork. There's no need to introduce a new authentication enforcement layer, licensing mechanism, or complicated plugin-level access control.

Since `dsh-auth` already detects whether it's running inside the desktop and can determine the login state, we can make login a **mandatory desktop startup experience** with just a few behavioral changes.

The desired behavior:

1. When running inside DSH Desktop, check the existing authentication state.
2. If not logged in, automatically show the login dialog.
3. Remove the close button from the login dialog.
4. Disable dismissal by clicking outside the dialog.
5. Prevent Escape or other ordinary dismissal actions from closing it.
6. After successful login, close the dialog and continue normal operation.
7. When already logged in, don't show the dialog.

No additional authentication infrastructure is necessary.

## **Minimal implementation in&#x20;**`dsh-auth`

I checked the current implementation. The relevant code is already nicely centralized:

- `packages/dsh-auth/src/client/index.tsx` — client initialization, authentication state and UI registration.
- `packages/dsh-auth/src/client/client.ts` — `auth.isAuthenticated()`, `auth.login()` and session restoration.
- `packages/dsh-auth/src/client/ui/login-dialog.ts` — the actual DOM-based login modal.

The smallest change is to reuse these existing components rather than introduce another modal or auth service.

### **1. Make the login dialog non-dismissible**

In `login-dialog.ts`:

- Remove creation and registration of the × close button.
- Remove the backdrop-click close handler.
- Remove Escape-to-close behavior.
- Keep programmatic `closeLoginDialog()` intact.

The iframe's own `close_dialog` message should also not dismiss the mandatory login dialog while authentication is incomplete.

### **2. Automatically open login**

In `client/index.tsx`, after session restoration and host-mode resolution:

- Check whether the runtime is the DSH desktop.
- Check `client.auth.isAuthenticated()`.
- If signed out, call `client.auth.login()`.
- Subscribe to authentication state changes so a logout while the desktop is running opens the login dialog again.
- Avoid repeatedly opening the dialog while it is already open.

### **3. Preserve existing authentication behavior**

- Successful login closes the dialog through the existing credential-success flow.
- Existing host-mode authentication remains owned by the EDA host.
- Keep the sidebar login/account entrypoint.
- Keep the existing authentication APIs and credential transport unchanged.

### **4. One important implementation detail**

There is already a shared shell-context utility:

`@huaqiu/dsh-plugin-utils/client`

It exposes `optionalClientHostOf(ctx)`, which identifies the desktop shell. This is preferable to checking `window.dshDesktop`, Electron globals, or URL parameters.

One small correction: `dsh-auth` currently doesn't directly depend on this utility, so either add that workspace dependency or read the existing `hostShell` service directly.

Also, distinguish between:

- **DSH Desktop shell:** mandatory login.
- **DSH Web:** retain current optional login behavior.
- **EDA host mode:** preserve EDA-owned authentication and native login dialog behavior.

## **Acceptance criteria**

| Scenario            | Expected behavior                            |
| ------------------- | -------------------------------------------- |
| Desktop, signed out | Login dialog appears automatically           |
| Desktop, signed in  | No login dialog                              |
| Click outside       | Dialog stays open                            |
| Press Escape        | Dialog stays open                            |
| Close button        | Not present                                  |
| Login succeeds      | Dialog closes automatically                  |
| Login fails         | Dialog remains available for retry           |
| User logs out       | Login dialog appears again                   |
| DSH Web             | Existing behavior unchanged                  |
| EDA embedded host   | Existing host-owned login behavior unchanged |

## **Scope**



Small change

&#x20;No new packages or services are fundamentally required.



I would keep this entirely within `packages/dsh-auth`, with a small dependency addition only if we choose to reuse the host-context helper.

**One thing I would explicitly avoid:** modifying the DSH core shell, introducing a global route guard, or blocking individual plugins. This is a login UX requirement, not a security boundary. Users can still disable plugins, and that's acceptable for an open-source distribution.

Suggested commit:

`feat(dsh-auth): require login in desktop shell`

This should be a relatively small change with focused tests around dialog dismissal, automatic login, and logout-triggered login.