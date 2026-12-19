<p align="center">
  <img src="./logo.png" alt="NESVibes logo" width="420" />
  <br />
  <!-- repo-tagline:start -->
  <strong>🎮 Play NES homebrew and public-domain games in your browser 🕹️</strong>
  <!-- repo-tagline:end -->
</p>

<p align="center">
  <a href="https://github.com/tsilva/nesvibes/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/tsilva/nesvibes/ci.yml?branch=main&amp;label=CI" alt="CI workflow status on main" /></a>
  <a href="https://github.com/tsilva/nesvibes/actions/workflows/production-delivery.yml?query=branch%3Amain"><img src="https://img.shields.io/github/actions/workflow/status/tsilva/nesvibes/production-delivery.yml?branch=main&amp;label=Deploy" alt="Production delivery workflow status on main" /></a>
  <a href="https://github.com/tsilva/nesvibes/blob/main/.github/workflows/ci.yml"><img src="https://img.shields.io/badge/Node.js%20tested-22-blue" alt="Tested with Node.js 22" /></a>
  <a href="https://github.com/tsilva/nesvibes/blob/main/LICENSE"><img src="https://img.shields.io/badge/Code-MIT-blue" alt="MIT license for project code" /></a>
</p>

NESVibes plays NES homebrew and public-domain games in your browser. Choose
a bundled game or drop your own compatible `.nes` file onto the stage.

## Play

Open the [live player](https://nesvibes.tsilva.eu) and select a game. Use
arrow keys to move, Z for B, X for A, Enter for Start, and Shift for Select.
Touch controls and fullscreen are available.

## Run locally

From the checkout:

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm dev --port auto
```

Open the printed local URL.

[NESVibes development and compatibility guide](docs/nesvibes-guide.md).

## License

[MIT License](LICENSE). Bundled ROMs retain their own notices under `static/roms`.
