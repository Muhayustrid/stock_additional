frappe.provide("stock_additional.operational_uom");

(() => {
	const state = globalThis.stock_additional.operational_uom;
	const installedForms = new WeakSet();

	function number(value) {
		if (value === null || value === undefined || value === "") return null;
		const result = Number(value);
		return Number.isFinite(result) ? result : null;
	}

	function responseValue(result) {
		return result?.message ?? result;
	}

	function escapeText(value) {
		const text = String(value ?? "");
		if (typeof frappe.utils?.escape_html === "function") return frappe.utils.escape_html(text);
		return text.replace(
			/[&<>"']/g,
			(character) =>
				({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
					character
				])
		);
	}

	function rowWarehouse(frm, row) {
		return row?.warehouse || frm?.doc?.set_warehouse || frm?.doc?.last_scanned_warehouse;
	}

	function validResolution(resolved) {
		const factor = number(resolved?.conversion_factor);
		if (!resolved?.uom || !resolved?.stock_uom || factor === null || factor <= 0) {
			throw new Error("Operational UOM resolution is invalid.");
		}
		return { ...resolved, conversion_factor: factor };
	}

	function previewValue(dialog, resolved) {
		const factor = resolved.conversion_factor;
		if (resolved.must_be_whole_number) {
			const fullUnits = number(dialog.get_value("full_units")) ?? 0;
			const looseStockQty = number(dialog.get_value("loose_stock_qty")) ?? 0;
			return fullUnits * factor + looseStockQty;
		}
		const operationalQty = number(dialog.get_value("operational_qty"));
		return operationalQty === null ? null : operationalQty * factor;
	}

	function setPreview(dialog, resolved) {
		const stockQty = previewValue(dialog, resolved);
		if (stockQty === null) return;
		return dialog.set_value("stock_qty", stockQty);
	}

	function dialogFields(resolved, row) {
		const factor = resolved.conversion_factor;
		const stockQty = number(row?.qty) ?? 0;
		const uom = escapeText(resolved.uom);
		const stockUOM = escapeText(resolved.stock_uom);
		const fields = [];
		if (resolved.must_be_whole_number) {
			fields.push(
				{
					fieldtype: "Float",
					fieldname: "full_units",
					label: __("Full Units"),
					default: Math.floor(stockQty / factor),
					description: __("One {0} equals {1} {2}.", [uom, factor, stockUOM]),
				},
				{
					fieldtype: "Float",
					fieldname: "loose_stock_qty",
					label: __("Loose Stock Qty"),
					default: stockQty - Math.floor(stockQty / factor) * factor,
					description: __("Enter zero or more loose {0}; one unit is {1} {0}.", [
						stockUOM,
						factor,
					]),
				}
			);
		} else {
			fields.push({
				fieldtype: "Float",
				fieldname: "operational_qty",
				label: __("Operational Qty"),
				default: stockQty / factor,
			});
		}
		fields.push({
			fieldtype: "Float",
			fieldname: "stock_qty",
			label: __("Stock Qty"),
			default: stockQty,
			read_only: 1,
		});
		return fields;
	}

	async function openCountDialog(frm, row) {
		if (!row?.item_code) return;

		const itemCode = row.item_code;
		const warehouse = rowWarehouse(frm, row);
		const resolved = validResolution(
			responseValue(
				await frappe.xcall("stock_additional.api.get_operational_uom", {
					item_code: itemCode,
					warehouse,
				}, "GET")
			)
		);
		const isCurrent = () => row.item_code === itemCode && rowWarehouse(frm, row) === warehouse;
		if (!isCurrent()) return;
		let dialog;
		const fields = dialogFields(resolved, row);
		const updatePreview = () => setPreview(dialog, resolved);
		fields.forEach((field) => {
			if (field.fieldname !== "stock_qty") field.onchange = updatePreview;
		});

		dialog = new frappe.ui.Dialog({
			title: __("Enter Operational Count"),
			fields,
			primary_action_label: __("Update"),
			primary_action: async () => {
				if (!isCurrent()) return;
				const values = dialog.get_values();
				const args = {
					item_code: itemCode,
					warehouse,
				};
				if (resolved.must_be_whole_number) {
					args.full_units = values.full_units;
					args.loose_stock_qty = values.loose_stock_qty;
				} else {
					args.operational_qty = values.operational_qty;
				}

				const result = responseValue(
					await frappe.xcall("stock_additional.api.get_operational_count", args, "GET")
				);
				const stockQty = number(result?.stock_qty);
				if (stockQty === null) throw new Error("Operational count response is invalid.");
				if (!isCurrent()) return;

				await frappe.model.set_value(row.doctype, row.name, { qty: stockQty });
				dialog.hide();
			},
		});
		dialog.show();
		return dialog;
	}

	function addRowButton(frm, gridRow) {
		if (!gridRow?.doc || frm?.doc?.docstatus > 0 || gridRow.doc.docstatus > 0) return;
		if (gridRow.grid?.is_editable && !gridRow.grid.is_editable()) return;
		if (!gridRow.row || gridRow.row.find?.(".operational-count-button")?.length) return;

		const button = $(
			`<button type="button" class="btn btn-xs btn-default operational-count-button">${__(
				"Enter Operational Count"
			)}</button>`
		);
		// ponytail: read fresh doc at click time; captured row becomes stale after grid re-render
		button.on("click", () => openCountDialog(frm, gridRow.doc));
		button.appendTo(gridRow.row);
	}

	function install(frm) {
		if (!frm || installedForms.has(frm)) return frm;
		installedForms.add(frm);
		$(frm.wrapper).on("grid-row-render", (_event, gridRow) => addRowButton(frm, gridRow));
		for (const gridRow of frm.fields_dict?.items?.grid?.grid_rows || []) {
			addRowButton(frm, gridRow);
		}
		return frm;
	}

	Object.assign(state, {
		add_stock_reconciliation_row_button: addRowButton,
		install_stock_reconciliation_adapter: install,
		open_operational_count_dialog: openCountDialog,
	});

	frappe.ui.form.on("Stock Reconciliation", {
		refresh(frm) {
			install(frm);
		},
	});
})();
