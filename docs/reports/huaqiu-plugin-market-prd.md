# Huaqiu Plugin Market PRD

Let's come out the mini self-contained full-stack plugin market for e2e testing and integration.  While the backend team will come out the API spec following our POC.

Here're the works from our previous conversations:

- The current POC :

 <https://github.com/Huaqiu-Electronics/huaqiu-plugin-market>   (/Users/admin/code/huaqiu-plugin-market)

- The API spec they provided following the POC:
 <https://github.com/Huaqiu-Electronics/dsh-pcb-eda/blob/main/docs/reports/huaqiu-plugin-market-api.md>

- The client side code ( It's a dsh plugin which integrate with the production backend , and provide the UI for the plugin market) :

 <https://github.com/Huaqiu-Electronics/dsh-pcb-eda/tree/main/packages/dsh-plugin-market> (/Users/admin/code/dsh-pcb-eda)

The POC defines the target marketplace architecture and API contract. Existing production implementations are reusable references, not compatibility constraints.
The backend and DSH client may both be refactored to support the unified artifact model.

## Scope

Huaqiu user can share and publish their local installation to the server, and appear in the market after it's approved
No npm or github integration is required.

Besides the existing standard dsh plugin , we'd also support uploading and installing the standard skills. Our market will support both dsh plugin and skills as its artifacts.

In the following context, artifacts are the plugins/skills.

## Philosophy

- Delivery first, no over-engineering

## Supporting uploading , installing and managing skills

- Confirm how dsh (<https://github.com/deepseek-ai/deepseek-harness>) discover, load and execute the skills in its source. Our plugin market shall list the skills available in user's local installation (/Users/admin/code/deepseek-harness).
- Package the skills into a zip file and upload to the server on creating or updating.
- Our market shall install the skills from the market to where dsh will load them.
- A lightweight way to identify the version e.g. a VERSION file in the root of the zip file.

## Identification and ownership

Every new artifact shall own an explicit unique identifier , follow npm's package name policy to perform the identification and naming checking for both dsh plugin and skills.
It's the author's responsibility to ensure the uniqueness of the identifier , while server side will reject the creating if the identifier is already used by another artifact.

## Uploading ZIP

Reuse the existing oss API in  dsh-pcb-eda\packages\dsh-plugin-utils\src\huaqiu-upload.ts

## Updating existing artifacts

Only the author of a artifact can update the artifact by uploading a new version of the artifact.

Shall perform a semver version check, and must be greater than the existing one.

## Artifacts approval

Only approved artifacts will be listed in the market.

Approvement is simple, user with admin role can download the zip file and verify it manually. (It's already implemented in the production backend with a workflow) ,make it simple in our POC or reuse it if it already exists.

## Installation

Reuse dsh official's plugin installation mechanism, no guard/capability on our implementation.

If dsh's installation report error, report to user on the download link of that artifact so that user can download the artifact and install/modify it manually.

## Additional fields

1. On uploading

    - Short description
    - Long description ( Optional )
    - Categories
    - License ( Choose from a list)

2. On listing, besides the uploading fields, we'd also list the following fields
    - Update datetime ( Auto generated on uploading)

## Checking for updates

- Mini-effort is preferred , no hashing or any other complex mechanism that slow down the performance. e.g. a local manifest file to store the installed version of the artifact with a backend check.
- Show available updates count on the market tool-button in the left sidebar
- A quick way to update all the installed artifacts in the market page

## Categories

Besides the PCB EDA domain , borrow the categories from the awesome-dsh-plugin project

## References

- <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin> (/Users/admin/code/dsh-plugin/awesome-dsh-plugin)

- <https://github.com/dsh-market/dsh-market.git> (/Users/admin/code/dsh-plugin/dsh-market)

- @linxin666/dsh-client-ui-skill-explorer (<https://github.com/zhu1090093659/dsh-web/tree/main/packages/dsh-skill-explorer> , can be installed from npm) on standard skills management in dsh
