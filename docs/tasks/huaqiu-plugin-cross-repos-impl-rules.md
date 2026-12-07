## **Cross-repository implementation rules**

These are shared constraints for both Codex tasks. They should be reflected in each repository's own `AGENTS.md` or task-specific instructions, not implemented as a third shared runtime package.

| Contract                        | Owner                               |
| ------------------------------- | ----------------------------------- |
| OpenAPI specification           | `huaqiu-plugin-market`              |
| Database schema and migrations  | `huaqiu-plugin-market`              |
| Submission/review state machine | `huaqiu-plugin-market`              |
| Artifact URL and SHA-512        | Marketplace publishes; DSH verifies |
| Datastream upload utility       | Existing `dsh-plugin-utils`         |
| Plugin package format           | DSH plugin contract                 |
| ZIP installation and extraction | DSH plugin                          |
| Local plugin lifecycle          | DSH runtime / new manager           |
| Bundled plugin selection        | `hardware-engineering` profile      |
| First-launch activation         | DSH desktop/profile integration     |

### **Recommended implementation order**

1. **Inspect the profile and desktop packaging mechanism first.** Confirm exactly how selected plugins are bundled and activated on first launch. This is the critical integration boundary that neither repository should guess.
2. Define the plugin manifest and marketplace OpenAPI contract.
3. Implement the local ZIP installer and lifecycle adapter in `dsh-pcb-eda`, initially using a local test ZIP.
4. Implement the marketplace catalog and immutable version API.
5. Integrate Datastream submission and the review workflow.
6. Build the hardware-engineering profile with the selected plugins.
7. Verify the final packaged desktop installation and first-launch behavior.

**One architectural rule I would enforce throughout:** the profile decides *what ships*, the marketplace decides *what is approved and available*, and the DSH Plugin Manager decides *what is installed and active locally*. Keeping these three decisions separate prevents the marketplace, profile, and local runtime from becoming competing sources of truth.


## NOTE

No need for the packaged DSH desktop verification, it takes too long to build and package, inspect how launch-dsh:standalone works use /Users/admin/code/dsh-pcb-eda/.agents/skills/dsh-web-profile-dev-loop is OK so as to speed up the dev loop. I'll build and package the dsh desktop on Windows then test manually.