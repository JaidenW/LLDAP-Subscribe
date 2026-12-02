# Release publishing

[Back to README](../README.md) · [Setup guide](setup.md)

The publisher defaults to **JaidenW/LLDAP-Subscribe**, **watlingj/lldap-subscribe**, and **watlingj/lldap-subscribe-bot**. It creates missing public repositories, checks a clean source snapshot, smoke-tests the web container, publishes versioned and `latest` images, then creates the GitHub release with source, checksums and a Compose file that pulls the published images. Use a new version for each publication.

Install **Node.js 24**, **Git**, **GitHub CLI**, and **Docker Desktop** (Linux containers) or Docker Engine with Compose and Buildx. Start Docker. Sign in with `gh auth login` using the JaidenW account, then run `npm ci` in this project. The Docker builder needs support for both target architectures.

Prepare a local package without uploading anything.

```sh
npm run release
```

Inspect the generated `.release/lldap-subscribe-0.1.2-*/source` directory, its `SHA256SUMS`, and the source archive. Preparation checks TypeScript, runs integration tests, builds the frontend and scans source and compiled output for known credential formats and values from local settings. Source snapshots contain selected files from this project. Runtime data, saved branding uploads, `.env`, database files, local history, dependencies and build output are excluded. The two public banner assets are included.

For publication, create a Docker Hub personal access token with **Read & Write** access and permission to create repositories. In PowerShell, enter it at a hidden prompt and publish.

```powershell
gh auth login
$releaseCredential = Read-Host 'Docker Hub access token' -AsSecureString
$env:DOCKERHUB_TOKEN = [System.Net.NetworkCredential]::new('', $releaseCredential).Password
$env:DOCKERHUB_USERNAME = 'watlingj'
try {
    node scripts/release.mjs --version 0.1.2 --publish
    if ($LASTEXITCODE -ne 0) { throw 'Publishing did not complete.' }
} finally {
    Remove-Item Env:DOCKERHUB_TOKEN -ErrorAction SilentlyContinue
}
```

The PowerShell wrapper `.\scripts\publish.ps1 -Version 0.1.2 -Publish` runs the same publisher. Authentication comes from GitHub CLI and the terminal environment. Tokens are passed to Docker login through standard input. Supply a new version for subsequent releases. An existing tag stops publication for that version. Failed publication can leave a repository, a source commit or an uploaded image in place. Review the reported stage before retrying.

Repository and image targets can be overridden with `--github owner/repository` and `--docker namespace/image`. `--platforms linux/amd64` selects a single architecture. Existing remote files and history are preserved. For an existing repository, the publisher scans the current checkout. Review any pre-existing history separately before making it public. [GitHub CLI repository creation](https://cli.github.com/manual/gh_repo_create), [Docker Hub repository creation](https://docs.docker.com/reference/api/hub/latest/operations/CreateRepository/), [Docker image publication](https://docs.docker.com/reference/cli/docker/buildx/build/)
