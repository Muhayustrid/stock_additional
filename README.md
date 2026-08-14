### Stock Additional

ERPNext extensions for stock scanning and inventory workflows

### Installation

You can install this app using the [bench](https://github.com/frappe/bench) CLI:

```bash
cd $PATH_TO_YOUR_BENCH
bench get-app $URL_OF_THIS_REPO --branch N
bench install-app stock_additional
```

### Contributing

This app uses `pre-commit` for code formatting and linting. Please [install pre-commit](https://pre-commit.com/#installation) and enable it for this repository:

```bash
cd apps/stock_additional
pre-commit install
```

Pre-commit is configured to use the following tools for checking and formatting your code:

- ruff
- eslint
- prettier
- pyupgrade

### License

mit

## Shell release

This release installs only the app and its module. It does not own runtime
hooks, DocTypes, Custom Fields, migrations, or assets. Feature ownership moves
in the coordinated cutover release.

This shell requires ERPNext through `required_apps = ["erpnext"]`. It is tested
with Frappe Framework `>=16.0.0,<17.0.0`.
