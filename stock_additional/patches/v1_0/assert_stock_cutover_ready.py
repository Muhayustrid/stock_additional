from stock_additional.migration import preflight


def execute() -> None:
	report = preflight.run(phase="staged_upgrade")
	preflight.assert_clean(report, phase="staged_upgrade")
