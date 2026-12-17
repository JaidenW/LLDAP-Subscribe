# Release publishing

[Back to README](../README.md) · [Setup guide](setup.md)

The publisher defaults to **JaidenW/LLDAP-Subscribe**, **watlingj/lldap-subscribe**, and **watlingj/lldap-subscribe-bot**. It creates missing public repositories, checks a clean source snapshot, smoke-tests the web container, then publishes in this order: commit the working tree and push GitHub `main`, publish versioned and `latest` Docker images, push the version tag, and create the GitHub release with source, checksums and a Compose file that pulls the published images. GitHub therefore never lags Docker Hub. Use a new version for each publication.

Install **Node.js 24**, **Git**, **GitHub CLI**, and **Docker Desktop** (Linux containers) or Docker Engine with Compose and Buildx. Start Docker. Sign in with `gh auth login` using the JaidenW account, then run `npm ci` in this project. The Docker builder needs support for both target architectures.

Prepare a local package without uploading anything.

```sh
npm run release
```

Inspect the generated `.release/lldap-subscribe-0.2.0-*/source` directory, its `SHA256SUMS`, and the source archive. Preparation checks TypeScript, runs integration tests, builds the frontend and scans source and compiled output for known credential formats and values from local settings. Source snapshots contain selected files from this project. Runtime data, saved branding uploads, `.env`, database files, local history, dependencies and build output are excluded. The two public banner assets are included.

For publication, create a Docker Hub personal access token with **Read & Write** access and permission to create repositories. In PowerShell, enter it at a hidden prompt and publish.

```powershell
gh auth login
$releaseCredential = Read-Host 'Docker Hub access token' -AsSecureString
$env:DOCKERHUB_TOKEN = [System.Net.NetworkCredential]::new('', $releaseCredential).Password
$env:DOCKERHUB_USERNAME = 'watlingj'
try {
    node scripts/release.mjs --version 0.2.0 --publish
    if ($LASTEXITCODE -ne 0) { throw 'Publishing did not complete.' }
} finally {
    Remove-Item Env:DOCKERHUB_TOKEN -ErrorAction SilentlyContinue
}
```

The PowerShell wrappers `.\scripts\publish.ps1 -Version 0.2.0 -Publish` and the local `.\publish-docker.local.ps1 -Version 0.2.0` run the same full publisher — neither is Docker-only. Authentication comes from GitHub CLI (`gh auth login`) and the Docker Hub token prompt or terminal environment. Tokens are passed to Docker login through standard input and are never committed or logged.

Before the Docker stage, the publisher commits the working tree on `main` and pushes it. `git add -A` respects `.gitignore`, so `.env`, `data/`, `.release/` and the local wrapper are never committed; untracked files outside the release allowlist in `scripts/release-files.mjs` stop publication instead of being committed by accident, and staged files are credential-scanned. Publish from `main` with `origin` pointing at the target repository, and pull first if `origin/main` has moved.

Publishing is resumable: if a stage fails, fix the cause and rerun the same command with the same version. A pushed commit is reused, image pushes overwrite the same version tag, an existing tag without a release resumes at the image stage, and an existing tag plus release reports the version as already published. Changed code after tagging needs a new version — the publisher refuses to publish different code under an existing tag.

Repository and image targets can be overridden with `--github owner/repository` and `--docker namespace/image`. `--platforms linux/amd64` selects a single architecture. Existing remote files and history are preserved. For an existing repository, the publisher scans the current checkout. Review any pre-existing history separately before making it public. [GitHub CLI repository creation](https://cli.github.com/manual/gh_repo_create), [Docker Hub repository creation](https://docs.docker.com/reference/api/hub/latest/operations/CreateRepository/), [Docker image publication](https://docs.docker.com/reference/cli/docker/buildx/build/)
