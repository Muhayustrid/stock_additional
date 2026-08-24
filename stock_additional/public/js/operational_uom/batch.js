(() => {
	const refreshVersions = new WeakMap();

	function escapeText(value) {
		const text = String(value ?? "");
		if (typeof frappe.utils?.escape_html === "function") return frappe.utils.escape_html(text);
		return text.replace(/[&<>"']/g, (character) => ({
			"&": "&amp;",
			"<": "&lt;",
			">": "&gt;",
			'"': "&quot;",
			"'": "&#39;",
		}[character]));
	}

	function appendBalance(target, title, balance, warehouse) {
		const heading = warehouse
			? `${escapeText(__("Warehouse"))}: ${escapeText(warehouse)}`
			: escapeText(title);
		const stockLabel = escapeText(__("Stock Qty"));
		const operationalLabel = escapeText(__("Operational Qty"));
		target.append(`
			<div class="row" style="margin-bottom: 10px;">
				<div class="col-sm-12 small" style="padding-top: 3px;"><strong>${heading}</strong></div>
				<div class="col-sm-6 small" style="padding-top: 3px;">${stockLabel}: ${escapeText(balance.stock_qty)} ${escapeText(balance.stock_uom)}</div>
				<div class="col-sm-6 small" style="padding-top: 3px;">${operationalLabel}: ${escapeText(balance.operational_qty)} ${escapeText(balance.operational_uom)}</div>
				<div class="col-sm-12 small" style="padding-top: 3px;">${escapeText(balance.display)}</div>
			</div>`);
	}

	function render(frm, data) {
		const section = frm.dashboard.add_section("", __("Operational Stock Levels"));
		const rows = $("<div></div>").appendTo(section);
		if (data.total) appendBalance(rows, __("Total"), data.total);
		(data.warehouses || []).forEach((balance) => appendBalance(rows, "", balance, balance.warehouse));
		frm.dashboard.show();
	}

	frappe.ui.form.on("Batch", {
		refresh(frm) {
			const version = (refreshVersions.get(frm) || 0) + 1;
			refreshVersions.set(frm, version);
			if (frm.is_new()) return;
			frappe.call({
				type: "GET",
				method: "stock_additional.batch.get_operational_batch_balance",
				args: { batch_no: frm.doc.name },
				callback: (response) => {
					if (refreshVersions.get(frm) !== version) return;
					if (response.message) render(frm, response.message);
				},
			});
		},
	});
})();
