# The database image of the stack is mirrored into GHCR, so a server that cannot
# reach Docker Hub can still install PlugLMS. The wrapper adds the
# `org.opencontainers.image.source` label of this repository: without that label
# the package is not linked to the repository and the GitHub token of the
# release workflow is refused with `403 write_package`.
#
# The image itself is the official one, unchanged: same base, same layers, same
# entrypoint and same configuration, only the metadata of the mirror differs.
FROM postgres:16-alpine
