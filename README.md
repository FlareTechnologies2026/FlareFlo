# FlareFlo

A sales team in a box for early-stage B2B founders.

- **Set up and run:** [docs/build/PROGRESS.md](docs/build/PROGRESS.md)
- **Deploy and run in production:** [deploy/README.md](deploy/README.md), [docs/runbook.md](docs/runbook.md)
- **Product, stack and conventions:** [docs/build/00-overview.md](docs/build/00-overview.md)

| Command                                         | What it does         |
| ----------------------------------------------- | -------------------- |
| `npm run dev`                                   | Web app on port 3000 |
| `npm run worker`                                | Background jobs      |
| `npm run lint`, `npm run typecheck`, `npm test` | The checks CI runs   |
| `npm run test:e2e`                              | Browser tests        |
