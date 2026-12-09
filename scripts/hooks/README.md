# Installer hooks

Optional shell hooks run at fixed points of `scripts/install.sh`.
A hook is a file named `<stage>.sh` in this folder; the installer sources it
after its own step finished. Missing hooks are skipped silently.

| Stage         | When it runs                                              |
| ------------- | --------------------------------------------------------- |
| `pre_install` | After preflight, before packages/questions                 |
| `post_build`  | After `npm ci` + build, before secrets/.env finalization   |
| `pre_update`  | After the update confirmation, before any change           |
| `post_update` | After a successful update                                  |
| `post_install`| After a successful install and health check                |

Conventions:

- Fail (non-zero) to abort with a clear message — the installer logs it.
- All installer libraries are already sourced, so helpers like `log`, `env_set`
  or `run_silent` are available.
- Hooks live in the repo, so updates replace them; put host-specific values in
  `/opt/pluglms/data/` (never overwritten by updates) if you need persistence.
