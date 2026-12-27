# Security Policy

## Supported versions

Security fixes are made on the current `1.x` line and released to npm as `devboiler`.
Older releases are not maintained; upgrade to the latest published version to
receive fixes.

## Reporting a vulnerability

Please do **not** open a public issue, pull request, or discussion for a security
problem.

Use GitHub's private vulnerability reporting instead:

**https://github.com/natededev/devboiler-cli/security/advisories/new**

This creates a private security advisory that only the maintainers can see.
Please include:

- the affected `devboiler` version (`devboiler --version`),
- your Node.js version and operating system,
- a short description of the issue and its impact,
- reproduction steps or a proof of concept, if you have one.

## What to expect

- We aim to acknowledge a report within a few days.
- We will confirm the issue, work on a fix in a private fork, and credit you in
  the advisory and the changelog unless you ask to stay anonymous.
- Please give us a reasonable window to ship a fix before any public disclosure.

## Scope

`devboiler` is a local CLI: it scaffolds projects and installs packages through
your package manager. Reports about vulnerabilities in generated dependencies
(for example React, Vite, Tailwind CSS, Zustand, React Router, ESLint, or
`create-vite`) should go to the respective upstream project; we will still pass
on anything that affects the code we generate.
