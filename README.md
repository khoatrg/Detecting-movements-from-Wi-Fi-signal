# TRACE/MAP — Change Impact Explorer

TRACE/MAP is a local web app that maps source imports from your Git working
tree, estimates which modules and tests may be affected by a change, and
explains each ranking with dependency distance and recent file churn. It uses
Node.js built-ins only and does not execute code from the repository being
analyzed.

## Requirements

- Node.js 20 or newer
- Git installed
- A local Git repository containing JavaScript, TypeScript, or Python source

## Run

From this project directory, analyze the current repository:

```sh
npm start
```

Or point the app at another local Git repository:

```sh
npm start -- /absolute/path/to/your/repository
```

Then open [http://127.0.0.1:3000](http://127.0.0.1:3000). Set `PORT` to use a
different local port. The service binds to loopback only; it does not accept a
repository path through the web UI or expose source file contents over the API.

The dashboard starts with supported source files changed in the working tree
relative to `HEAD`. Select any indexed file for a what-if impact analysis.
Refresh after making changes to update the Git status view.

## Analysis

- JavaScript and TypeScript relative `import`, `export ... from`, `require`,
  and literal dynamic imports are resolved to files in the repository.
- Python local `import` and `from ... import` statements are mapped to files.
- The analyzer builds a reverse dependency graph to find transitive dependents.
- Tests are identified by common test directories and filename suffixes.
- Git history over the latest 100 commits contributes a capped churn bonus.
- The interactive graph and each file’s explanation show the relationship
  behind the score. Scores rank investigation priority; they are not
  probabilities, test coverage, or proof that a file will fail.

The analyzer skips hidden directories, common generated/dependency directories,
files above 512 KiB, and repositories exceeding 2,500 source files or 20 MiB of
source. Import parsing is static and heuristic: dynamic paths, aliases,
generated code, runtime reflection, and many language ecosystems are not
covered. Current analysis compares the working tree with `HEAD`; it does not
compare branches or analyze test coverage reports.

## Tests

Run parser, graph, risk ranking, and Git integration tests:

```sh
npm test
```

## Privacy

Repository paths and source contents remain on the local machine. The API
returns file paths and impact metadata only; it does not transmit or persist
source code. Treat the results as review guidance and run the relevant tests
before merging.
