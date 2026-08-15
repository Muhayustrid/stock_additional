from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.model.document import Document
from frappe.tests import IntegrationTestCase

from stock_additional.patches.v1_0 import assert_stock_cutover_ready


class TestStockCutoverPatch(IntegrationTestCase):
	def test_patches_file_registers_cutover_patch(self):
		app_root = Path(__file__).parents[1]
		patches = (app_root / "patches.txt").read_text()
		self.assertEqual(
			patches,
			"[pre_model_sync]\n"
			"stock_additional.patches.v1_0.assert_stock_cutover_ready\n"
			"\n"
			"[post_model_sync]\n",
		)

	@patch(
		"stock_additional.patches.v1_0.assert_stock_cutover_ready."
		"preflight.assert_clean"
	)
	@patch(
		"stock_additional.patches.v1_0.assert_stock_cutover_ready."
		"preflight.run",
		return_value={"phase": "staged_upgrade"},
	)
	def test_execute_checks_staged_upgrade_contract(self, run, assert_clean):
		assert_stock_cutover_ready.execute()
		run.assert_called_once_with(phase="staged_upgrade")
		assert_clean.assert_called_once_with(
			run.return_value,
			phase="staged_upgrade",
		)

	@patch(
		"stock_additional.patches.v1_0.assert_stock_cutover_ready."
		"preflight.run",
		return_value={"phase": "staged_upgrade"},
	)
	@patch(
		"stock_additional.patches.v1_0.assert_stock_cutover_ready."
		"preflight.assert_clean",
		side_effect=frappe.ValidationError("blocked"),
	)
	def test_execute_propagates_preflight_assertion_failure(self, assert_clean, run):
		with self.assertRaisesRegex(frappe.ValidationError, "blocked"):
			assert_stock_cutover_ready.execute()
		assert_clean.assert_called_once_with(
			run.return_value,
			phase="staged_upgrade",
		)

	@patch(
		"stock_additional.patches.v1_0.assert_stock_cutover_ready."
		"preflight.assert_clean"
	)
	@patch("stock_additional.patches.v1_0.assert_stock_cutover_ready.preflight.run")
	def test_execute_is_idempotent_and_read_only(self, run, assert_clean):
		reports = [
			{"phase": "staged_upgrade", "status": "clean"},
			{"phase": "staged_upgrade", "status": "clean"},
		]
		run.side_effect = reports
		write_attempt = AssertionError("cutover patch must be read-only")
		with (
			patch.object(frappe.db, "set_value", side_effect=write_attempt),
			patch.object(frappe.db, "delete", side_effect=write_attempt),
			patch.object(frappe.db, "commit", side_effect=write_attempt),
			patch.object(Document, "save", side_effect=write_attempt),
			patch.object(Document, "insert", side_effect=write_attempt),
		):
			assert_stock_cutover_ready.execute()
			assert_stock_cutover_ready.execute()

		self.assertEqual(reports[0], reports[1])
		self.assertEqual(run.call_count, 2)
		self.assertEqual(assert_clean.call_count, 2)
		self.assertEqual(assert_clean.call_args.args[0], reports[0])
		self.assertEqual(assert_clean.call_args_list[1].args[0], reports[1])
		self.assertEqual(assert_clean.call_args_list[0], assert_clean.call_args_list[1])
		self.assertEqual(run.call_args_list[0], run.call_args_list[1])
		self.assertEqual(assert_clean.call_args_list[0].kwargs, {"phase": "staged_upgrade"})
