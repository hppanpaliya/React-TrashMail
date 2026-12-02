# Dependency refresh

Checked 61 direct runtime and development dependency entries against the npm registry on 2026-12-02 UTC. Both lockfiles were refreshed. 43 installed versions matched the registry latest tag. The table records differences at verification time.

| Manifest | Package | Installed | Registry latest | Date latest clears the 14-day policy (UTC) |
| --- | --- | --- | --- | --- |
| mailserver | express-rate-limit | 8.7.4 | 8.7.5 | 2026-12-02 23:02 |
| mailserver | mailparser | 3.14.5 | 3.15.1 | 2026-12-14 07:42 |
| mailserver | mongodb | 7.9.0 | 7.9.1 | 2026-12-03 16:47 |
| mailserver | nodemailer | 10.6.0 | 10.6.2 | 2026-12-14 07:34 |
| mailserver | openid-client | 6.9.0 | 6.9.1 | 2026-12-04 12:26 |
| mailserver | smtp-server | 3.21.6 | 3.21.8 | 2026-12-14 07:41 |
| mailserver | undici | 8.12.4 | 8.14.0 | 2026-12-11 21:36 |
| mailserver | imapflow | 2.11.0 | 2.12.2 | 2026-12-04 09:32 |
| mailserver | mongodb-memory-server | 11.3.0 | 11.4.0 | 2026-12-05 21:04 |
| react | lucide-react | 1.75.0 | 1.86.0 | 2026-12-16 06:14 |
| react | react-router-dom | 7.18.5 | 7.18.7 | 2026-12-08 18:02 |
| react | @testing-library/jest-dom | 7.0.1 | 8.0.0 | 2026-12-03 03:09 |
| react | @testing-library/user-event | 14.6.12 | 14.6.14 | 2026-12-16 03:04 |
| react | eslint | 10.15.0 | 10.16.0 | 2026-12-11 16:23 |
| react | globals | 17.14.0 | 17.15.0 | 2026-12-15 13:53 |
| react | playwright | 1.65.1 | 1.65.2 | 2026-12-15 17:53 |
| react | vite | 8.3.8 | 8.4.1 | 2026-12-16 03:26 |
| react | vitest | 5.1.0 | 5.1.2 | 2026-12-09 11:52 |

The build targets Node 26 LTS, uses pnpm 12.22.0, and installs PM2 7.1.2 in Docker. pnpm 12.25.1 was the newer registry tag at verification time. Existing MongoDB database files and server versions require their own supported upgrade and restore procedure. Package updates are tested through frozen installs, the frontend and backend suites, and the production browser smoke test.

A separate audit of the installed production dependencies reported zero frontend advisories and one backend advisory for the Windows batch-file path in `cross-spawn`. The 7.1.0 fix clears the repository age gate on December 12, 2026 at 18:48 UTC. The full backend development tree also has four moderate advisories in glob/minimatch; their patched majors exceed the ranges currently selected by Jest's coverage tooling. Neither a production clean bill of health nor an advisory dismissal follows from passing the tests.
