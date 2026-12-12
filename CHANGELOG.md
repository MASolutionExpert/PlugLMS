# Changelog

All notable changes to PlugLMS are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are semver prereleases.

## [Unreleased]

### Fixed
- Excel roster import now checksum-validates national IDs after padding them back to 10 digits:
  a code whose leading zeros Excel stripped (9 or 8 digits) is repaired and imported, while a
  genuinely invalid code is rejected per row instead of being stored.

## [0.2.2-alpha.1] — installer 2.4.1: self-update repair

### Fixed
- The server self-update failed on releases whose JSON carried `tag_name` pretty-printed; the
  updater now reads every `tag_name` entry from the releases JSON in both compact and pretty form
  and always compares against the full release tag.
