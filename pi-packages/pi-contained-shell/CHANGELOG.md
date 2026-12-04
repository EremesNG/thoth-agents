# Changelog

All notable changes to this Thoth package are documented here in Keep a Changelog style.

## [Unreleased]

## [0.1.3] - 2026-12-03

### Fixed

- Restore contained Windows Bash execution with Pi 1.8 by passing commands through the environment instead of shell arguments.

## [0.1.2] - 2026-11-27

### Changed

- Run contained `bash` and `powershell` sequentially in emitted order.

## [0.1.1] - 2026-11-10

### Changed

- First CI release through npm trusted publishing; no runtime changes.

## [0.1.0] - 2026-11-09

### Added

- Contain Windows `bash` and `powershell` commands and their descendants in Job Objects, terminating them on timeout, abort, or shell exit.
- Fall back to Pi default execution with a session warning when the launcher is unavailable; leave non-Windows tools unchanged.
