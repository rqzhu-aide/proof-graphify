"""Prominent reader explanations must faithfully display the pinned evidence in context."""
from copy import deepcopy
import json
import re
import shutil
import subprocess

from support import CORE, R, TempCase, edit
from paper_core import projection, publish, sources
from paper_core.canonical import digest
from test_reader_projection import blocked_premise_fixture, cyclic_premise_fixture


class ReaderPublicationTests(TempCase):
    def fixture(self, name="paper", **kwargs):
        return super().fixture(name, coherent=True, **kwargs)

    def test_per_target_limits_follow_findings_and_keep_scientific_limits_visible(self):
        fixture = self.fixture().primary()
        with fixture.open(write=False) as db:
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            template = next(task for task in dataset["worklist"]["tasks"] if task["required"])
            common = dict(template, required=True, state="ready", role="independent", kind="composition",
                          outcome="supported", freshness="historical", dependency_support="available")
            variants = [{}, {"role": "coordinator", "freshness": None}, {"outcome": "gap"},
                        {"outcome": None}, {"freshness": "current"}, {"dependency_support": "unknown"},
                        {"dependency_support": "unavailable"}, {"role": "primary"},
                        {"kind": "source_fidelity"}]
            identities = [task["id"] for task in dataset["worklist"]["tasks"][:len(variants)]]
            self.assertEqual(len(identities), len(variants))
            dataset["worklist"]["tasks"] = [dict(common, id=identity, location=None, **variant)
                                              for identity, variant in zip(identities, variants)]
            dataset["summary"]["limitations"].append("Saved mixed scientific limitation remains visible.")
            envelope = publish.render_input(db, dataset, release=False, source_identity="pending-review-test")
        untouched = deepcopy(dataset)
        page = self.render(envelope, "pending-review")

        def scan_page(value):
            scan = publish._Scan()
            scan.feed(value.decode())
            return scan

        scan = scan_page(page)
        self.assertEqual(publish._visible_failures(scan, dataset, build=envelope["build"]), [])
        report = next(e for e in scan.elements if "data-reader-report-state" in e["attrs"])
        findings = next(e for e in scan.elements if "data-proof-findings" in e["attrs"])
        limits = next(e for e in scan.elements if "data-reader-review-limits" in e["attrs"])
        self.assertEqual([id(e) for e in report["parent"]["children"][:3]], [id(report), id(findings), id(limits)])
        self.assertNotIn("open", limits["attrs"])
        rows = [e for e in scan.elements if "data-proof-review-limit" in e["attrs"]]
        self.assertEqual([e["attrs"]["data-proof-review-limit"] for e in rows
                          if any(a is limits for a in self.ancestors(e))], identities)
        notes = [e for e in scan.elements if "data-proof-limitation" in e["attrs"]]
        self.assertTrue(notes)
        self.assertTrue(all(any(a is report for a in self.ancestors(e)) for e in notes))
        # Exercise the mechanical visibility rule itself, beyond the renderer's
        # independent canonical-markup receipt.
        for index in range(len(variants)):
            pattern = rb'(<li data-proof-review-limit="' + identities[index].encode() + rb'".*?</li>)'
            row = re.search(pattern, page, re.S)[1]
            for wrapper in (b'<details><summary>Other</summary>', b'<div hidden>'):
                end = b'</details>' if wrapper.startswith(b'<details') else b'</div>'
                altered = page.replace(row, wrapper + row + end, 1)
                failures = publish._visible_failures(scan_page(altered), dataset, build=envelope["build"])
                self.assertIn("current examination limitation lost its saved consequence: " + identities[index], failures)
        limits_heading = b"<summary>Per-target examination limits</summary>"
        note = re.search(rb'(<li data-proof-limitation\b.*?</li>)', page, re.S)[1]
        altered = page.replace(note, b"", 1).replace(limits_heading, limits_heading + note, 1)
        self.assertIn("saved scientific or mixed review limitations were omitted, changed or hidden",
                      publish._visible_failures(scan_page(altered), dataset, build=envelope["build"]))
        for before, after in ((limits_heading, b'<summary hidden>Per-target examination limits</summary>'),
                              (limits_heading, b'<summary inert>Per-target examination limits</summary>'),
                              (limits_heading, b'<summary><span hidden>Per-target examination limits</span></summary>'),
                              (limits_heading, b'<summary>Other details</summary>'),
                              (b' data-reader-review-limits', b' open data-reader-review-limits'),
                              (b' data-reader-review-limits', b' data-unrelated-details'),
                              (b'data-reader-review-level>', b'data-reader-review-level hidden>')):
            altered = page.replace(before, after, 1)
            self.assertNotEqual(altered, page)
            self.assertTrue(publish._visible_failures(scan_page(altered), dataset, build=envelope["build"]))
        self.assertEqual(dataset, untouched)

    def test_source_links_preserve_pinned_destinations_after_recapture(self):
        fixture = self.fixture().primary()
        def excerpt_labels(page):
            return b" ".join(re.findall(rb'<details\b[^>]*data-proof-passage="[^"]+"[^>]*><summary>.*?</summary>', page, re.S))

        def evidence_labels(page):
            return b" ".join(re.findall(rb'<p class="proof-reader-sources">(.*?)</p>', page, re.S))

        # Capture a later source, while the anchors still refer to captured v1.
        path = fixture.source_root / "paper.tex"
        with fixture.open(write=False) as db:
            available = projection.build_projection(db, audit_id=fixture.audit_id)
            available_input = publish.render_input(db, available, release=False, source_identity="available-source-test")
        available_page = self.render(available_input, "available-source-labels")
        available_labels = excerpt_labels(available_page)
        self.assertIn(b'data-proof-passage="anchors:anc_lem:1"', available_labels)
        self.assertIn(b'data-jump-record="anchors:anc_thm_proof:1"', evidence_labels(available_page))
        self.assertIn(b"paper.tex", available_labels)
        self.assertIn(b"line", available_labels)
        path.write_text(path.read_text(encoding="utf-8") + "\n% later source\n", encoding="utf-8")
        with fixture.open() as db:
            sources.capture_sources(db, files=["paper.tex"])
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            # Exercise physical-page labels and differently named historical paths
            # in a presentation fixture, without rewriting saved source evidence.
            for record in dataset["records"]:
                ref, body = record["ref"], record["body"]
                if ref["collection"] == "sources":
                    body["path"] = "captured-paper.pdf" if ref["version"] == 1 else "current-paper.pdf"
                elif ref["collection"] == "anchors" and ref["id"] in ("anc_lem", "anc_lem_proof", "anc_thm"):
                    body["locator"] = {"page": {"anc_lem": 18, "anc_lem_proof": 19, "anc_thm": 4}[ref["id"]],
                                       "start_line": None, "end_line": None, "label": None}
                elif ref["collection"] == "target_specs" and ref["id"] == "tgt_lem":
                    body["evidence_refs"] = ["anc_lem", "anc_lem_proof", "anc_thm"]
                elif ref["collection"] == "uses":
                    body["evidence_refs"] = ["anc_lem", "anc_thm_proof"]
            envelope = publish.render_input(db, dataset, release=False, source_identity="source-label-test")
        page = self.render(envelope, "plural-source-labels")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["failures"], [])
        labels = excerpt_labels(page)
        for anchor in (b"anc_lem", b"anc_lem_proof", b"anc_thm"):
            self.assertIn(b'data-proof-passage="anchors:' + anchor + b':1"', labels)
        self.assertIn(b'data-jump-record="anchors:anc_thm_proof:1"', evidence_labels(page))
        # Locators belong to captured anchors, without borrowing a later filename.
        self.assertNotIn(b"current-paper.pdf", labels)
        self.assertIn(b"page 18", labels)
        self.assertIn(b"page 19", labels)
        self.assertIn(b"page 4", labels)

        # Supplying captured metadata and a second file preserves the same
        # pinned destinations without consulting the filesystem or live head.
        captured = deepcopy(next(r for r in available["records"] if r["ref"]["collection"] == "sources"))
        captured["body"]["path"] = "captured-paper.pdf"
        appendix = deepcopy(captured)
        appendix["ref"]["id"] += "_appendix"
        appendix["body"]["path"] = "appendix.pdf"
        dataset["records"].extend([captured, appendix])
        next(r for r in dataset["records"] if r["ref"]["id"] == "anc_thm_proof")["body"]["source_id"] = appendix["ref"]["id"]
        captured_page = self.render(envelope, "captured-multiple-file-labels")
        self.assertEqual(publish.mechanical_acceptance(captured_page, dataset)["failures"], [])
        captured_labels = excerpt_labels(captured_page)
        self.assertIn(b'data-proof-passage="anchors:anc_lem:1"', captured_labels)
        self.assertIn(b'data-jump-record="anchors:anc_thm_proof:1"', evidence_labels(captured_page))
        self.assertNotIn(b"current-paper.pdf", captured_labels)
        self.assertIn(b"captured-paper.pdf, page 18", captured_labels)
        self.assertIn(b"captured-paper.pdf, page 19", captured_labels)
        self.assertIn(b"appendix.pdf", evidence_labels(captured_page))

    def test_audit_wide_finding_has_visible_evidence_and_a_working_destination(self):
        fixture = self.fixture().primary()
        with fixture.open() as db:
            fixture.apply(db, [edit("create", "findings", "fnd_audit", {
                "audit_id": fixture.audit_id, "target": R("audits", fixture.audit_id), "category": "presentation",
                "lifecycle": "open", "description": "Manuscript-wide notation needs a definition.",
                "evidence_refs": ["anc_thm"], "check_refs": [], "affected_uses": [],
                "impact_reason": "The notation is shared across the manuscript.", "resolution": None})], mode="primary")
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            output = self.path("audit-finding.html")
            receipt = publish.publish_report(db, projection=dataset, output=output, release=False)
        self.assertEqual(receipt["state"], "published")
        page = output.read_bytes()
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["failures"], [])
        self.assertIn(b'data-proof-detail="audit:aud_1"', page)
        self.assertIn(b"Manuscript-wide notation needs a definition.", page)
        self.assertEqual(dataset["summary"]["findings"]["open"], 1)
        self.assertEqual(next(row for row in dataset["record_locations"] if row["ref"]["id"] == "fnd_audit")["detail_key"],
                         "audit:aud_1")

    def test_scope_and_review_explanations_render_and_are_checked(self):
        for empty in (False, True):
            with self.subTest(empty=empty):
                fixture = self.fixture("scope_" + str(empty)).audit(mode="full")
                with fixture.open() as db:
                    audit = db.head("audits", fixture.audit_id)
                    exclusions = [{"target": R("items", name), "source_anchor_ids": [],
                        "reason": "Explicit exclusion", "consequence": "Result omitted from required work"}
                        for name in (("itm_lem", "itm_thm") if empty else ("itm_lem",))]
                    additions = [] if empty else [fixture.item_edit("itm_setup", "assumption", "Setup", "anc_lem", "anc_lem_proof")]
                    fixture.apply(db, [*additions, edit("replace", "audits", audit.id,
                        dict(audit.body, exclusions=exclusions,
                             targets=[] if empty else list(fixture.ITEM_REFS)), audit.version)], mode="primary")
                    dataset = projection.build_projection(db, audit_id=fixture.audit_id)
                    envelope = publish.render_input(db, dataset, release=False, source_identity="scope-test")
                page = self.render(envelope, "scope_" + str(empty))
                self.assertEqual(publish.mechanical_acceptance(page, dataset)["failures"], [])
                explanation = dataset["summary"]["factual"]["independent_review"]["explanation"].encode()
                self.assertIn(explanation, page)
                self.assertIn(dataset["summary"]["factual"]["scope"]["explanation"].encode(), page)
                self.assertIn(b"Requested scope: Full paper. Recorded exclusions: " + str(len(exclusions)).encode() + b".", page)
                scan = publish._Scan()
                scan.feed(page.decode())
                accounting = next(e for e in scan.elements if "data-proof-summary-details" in e["attrs"])
                self.assertNotIn("open", accounting["attrs"])
                exclusion_rows = [e for e in scan.elements if e["attrs"].get("data-proof-fact", "").startswith("exclusion.")]
                self.assertEqual(len(exclusion_rows), len(exclusions))
                self.assertTrue(all(any(parent is accounting for parent in self.ancestors(e)) for e in exclusion_rows))
                altered = page.replace(explanation, b"Independent review was completed.")
                self.assertIn("visible scientific summary differs from the assessed snapshot facts",
                    publish.mechanical_acceptance(altered, dataset)["failures"])

    def test_older_factual_projection_without_explanations_still_renders(self):
        fixture = self.fixture().primary()
        with fixture.open(write=False) as db:
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            dataset["summary"]["factual"]["independent_review"].pop("explanation")
            envelope = publish.render_input(db, dataset, release=False, source_identity="old-projection-test")
        page = self.render(envelope, "older-facts")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["failures"], [])
        self.assertIn(b"Independent review: pending.", page)

    def support_paper(self, *, alternative=False):
        fixture = blocked_premise_fixture(self.fixture(), alternative=alternative)
        with fixture.open(write=False) as db:
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="reader-support-test")
        return dataset, envelope

    def reader_paper(self, *, with_parts=False):
        fixture = self.fixture().primary()
        with fixture.open() as db:
            theorem = db.head("items", "itm_thm")
            setup = db.head("scopes", "scp_plain")
            use = db.head("uses", "use_lem_thm")
            step = fixture.item_edit("itm_step", "intermediate_result", "Internal bound", "anc_thm", "anc_thm_proof")
            step["body"]["owner_id"] = "itm_thm"
            new_statement = {"form": "synopsis", "text": "New synopsis, distinct from the exact audited statement."}
            edits = [
                edit("replace", "items", theorem.id, dict(theorem.body, statement=new_statement,
                    proof_idea=r"Use $a_n \le 1$, then the criterion. Literal <script>alert(1)</script>."), theorem.version),
                fixture.item_edit("itm_setup", "assumption", "Assumption A", "anc_lem", "anc_lem_proof"),
                edit("replace", "scopes", setup.id, dict(setup.body, assumptions=[R("items", "itm_setup")],
                    conditions=[r"$n > 0$"], binders=[{"symbol": "n", "domain": "positive integers", "quantifier": "forall"}]), setup.version),
                edit("replace", "uses", use.id, dict(use.body, reason="Supplies the first bound.", regime=r"$n > 0$"), use.version),
                edit("create", "uses", "use_second", dict(use.body, reason="Supplies a different contribution.", regime=r"$n > 1$")),
                edit("create", "application_details", "use_second", {"use_id": "use_second", "group_id": "grp_thm",
                    "needed_form": {"form": "verbatim", "text": "Lemma 1 text"}, "substitutions": [], "state": "registered"}),
                step,
                edit("create", "uses", "use_internal", dict(use.body, **{"from": R("items", "itm_step")}, reason="Internal step.")),
                edit("create", "application_details", "use_internal", {"use_id": "use_internal", "group_id": "grp_thm",
                    "needed_form": {"form": "transcription", "text": "Internal bound"}, "substitutions": [], "state": "draft"}),
                edit("create", "findings", "fnd_reader", {"audit_id": fixture.audit_id, "target": R("groups", "grp_thm"),
                    "category": "inconclusive", "lifecycle": "open", "description": "The final bound is unable to verify.",
                    "evidence_refs": ["anc_thm_proof"], "check_refs": [], "affected_uses": [],
                    "impact_reason": "The recorded proof needs this bound.", "resolution": None})
            ]
            if with_parts:
                for suffix in ("one", "two"):
                    edits.append(edit("create", "parts", "prt_" + suffix, {"item_id": "itm_thm", "label": "Part " + suffix,
                        "statement": {"form": "transcription", "text": "Distinct assertion " + suffix},
                        "passages": [], "scope_id": None, "origin": "source"}))
            fixture.apply(db, edits)
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="reader-test")
        return dataset, envelope

    def resolution_paper(self, *, source_issue_open=False):
        # Render tests need saved records, without the legacy audit protocol in primary().
        fixture = self.fixture().structure()
        fixture.audit_id = "aud_resolution"
        resolution = r"Corrected $a_n \le 1$. Literal <script>alert(1)</script> & saved."
        with fixture.open() as db:
            fixture.apply(db, [edit("create", "audits", fixture.audit_id, {
                "paper_id": fixture.paper_id, "mode": "focused", "targets": list(fixture.ITEM_REFS),
                "exclusions": [], "protocol_version": "coherent-proof-audit/1", "independent_required": False,
                "qualification_id": None, "report_path": "reports/resolution.html", "global_tasks": [
                    {"kind": kind, "applicability": "not_applicable", "reason": "outside this fixture"}
                    for kind in ("global_consistency", "adversarial", "method_interface")]})],
                *fixture.ITEMS, mode="primary")
            fixture.apply(db, [edit("create", "findings", "fnd_resolution", {
                "audit_id": fixture.audit_id, "target": R("groups", "grp_thm"), "category": "proof_gap",
                "lifecycle": "resolved", "description": "The bound was questioned.",
                "evidence_refs": ["anc_thm_proof"], "check_refs": [], "affected_uses": [],
                "impact_reason": "The theorem uses this bound.", "resolution": resolution})], *fixture.ITEMS)
            packet = fixture.packet(db, *fixture.ITEMS, mode="primary")
            sources.review_sources(db, batch=fixture.batch([edit("create", "source_issues", "sis_resolution", {
                "source_id": fixture.source_id, "anchor_id": "anc_thm_proof", "category": "locator_limit",
                "description": "The formula was unreadable.", "lifecycle": "open" if source_issue_open else "resolved",
                "resolution": None if source_issue_open else resolution,
                "reviewer": "fixture"})], packet["packet_id"]))
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="resolution-test")
        return dataset, envelope

    def render(self, envelope, name="reader", *, expected_error=None):
        node = shutil.which("node")
        if not node:
            self.skipTest("shared Node is unavailable")
        source, output = self.path(name + ".json"), self.path(name + ".html")
        source.write_text(json.dumps(envelope), encoding="utf-8")
        result = subprocess.run([node, str(CORE / "renderer" / "render_projection.mjs"), str(source), str(output)],
                                capture_output=True, text=True, encoding="utf-8")
        if expected_error is not None:
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual("validate", json.loads(result.stderr)["stage"])
            self.assertIn(expected_error, result.stderr)
            self.assertFalse(output.exists())
            return
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return output.read_bytes()

    @staticmethod
    def html_spans(page, marker):
        text = page.decode()
        starts = [0]
        for line in text.splitlines(keepends=True):
            starts.append(starts[-1] + len(line))

        class Fields(publish._Scan):
            def field_offset(self):
                line, column = self.getpos()
                return starts[line - 1] + column

            def handle_starttag(self, tag, attrs):
                super().handle_starttag(tag, attrs)
                self.elements[-1]["start"] = self.field_offset()

            def handle_endtag(self, tag):
                for row in reversed(self.stack):
                    if row["tag"] == tag:
                        row["end"] = self.field_offset() + len(tag) + 3
                        break
                super().handle_endtag(tag)

        scan = Fields()
        scan.feed(text)
        return [(row["attrs"], text[row["start"]:row["end"]].encode()) for row in scan.elements
                if marker in row["attrs"] and "end" in row]

    def fields(self, page, *, context=None, field=None, scientific=False):
        marker = "data-scientific-path" if scientific else "data-reader-field"
        value = json.dumps([field]) if scientific else field
        return [fragment for attrs, fragment in self.html_spans(page, marker)
                if (context is None or attrs.get("data-reader-context") == context)
                and (field is None or attrs[marker] == value)]

    def test_resolutions_render_math_in_contextual_finding_and_canonical_record_fields(self):
        dataset, envelope = self.resolution_paper()
        untouched = deepcopy(envelope)
        page = self.render(envelope, "resolution-math")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        contextual = self.fields(page, context="finding:0", field="resolution")
        self.assertTrue(contextual)
        canonical = self.fields(page, field="resolution", scientific=True)
        self.assertEqual(2, len(canonical))
        for collection, identity in (("findings", "fnd_resolution"), ("source_issues", "sis_resolution")):
            pin = f'data-scientific-ref="{collection}:{identity}:1"'.encode()
            self.assertEqual(1, sum(pin in row for row in canonical))
        for row in contextual + canonical:
            self.assertIn(b"<math", row)
            self.assertIn(b'encoding="application/x-tex">a_n \\le 1</annotation>', row)
            self.assertIn(b"Corrected ", row)
            self.assertIn(b"&lt;script&gt;", row)
            self.assertIn(b"&amp; saved.", row)
            self.assertNotIn(b"<script>", row)
            altered = page.replace(row, row.replace(b"Corrected", b"Invented"), 1)
            self.assertEqual(publish.mechanical_acceptance(altered, dataset)["status"], "fail")
        self.assertEqual(untouched, envelope)

    def test_source_limitation_has_a_local_destination_without_a_current_finding(self):
        dataset, envelope = self.resolution_paper(source_issue_open=True)
        page = self.render(envelope, "limit-only")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        scan = publish._Scan()
        scan.feed(page.decode("utf-8"))
        overview = next(e for e in scan.elements if e["attrs"].get("data-reader-overview") == "item:itm_thm")
        controls = [e for e in scan.elements if "data-proof-card-focus" in e["attrs"]
                    and any(parent is overview for parent in self.ancestors(e))]
        self.assertEqual(len(controls), 2)
        self.assertIn("source limitation", "".join(controls[0]["text"]).lower())
        self.assertNotIn("finding", "".join(controls[0]["text"]).lower())
        for button in controls:
            target = [e for e in scan.elements if e["attrs"].get("id") == button["attrs"]["data-proof-card-focus"]]
            self.assertEqual(len(target), 1)
            self.assertTrue(any(parent is overview for parent in self.ancestors(target[0])))

    def test_older_input_without_resolution_fragments_keeps_escaped_literal_fallback(self):
        dataset, envelope = self.resolution_paper()
        for fragments in envelope["display"]["refs"].values():
            fragments.pop("resolution_html", None)
        page = self.render(envelope, "old-resolution-input")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        rows = self.fields(page, field="resolution") + self.fields(page, field="resolution", scientific=True)
        self.assertGreaterEqual(len(rows), 3)
        for row in rows:
            self.assertIn(b"$a_n \\le 1$", row)
            self.assertIn(b"&lt;script&gt;", row)
            self.assertNotIn(b"<math", row)
            self.assertNotIn(b"<script>", row)

    def test_resolution_fragment_addition_keeps_unknown_key_and_wrong_type_rejection(self):
        _, envelope = self.resolution_paper()
        pin = "findings:fnd_resolution:1"
        for index, (field, value, message) in enumerate((
            ("resolution_extra_html", "plain", "is not a known display fragment"),
            ("resolution_html", None, "resolution_html must be a string"),
            ("resolution_html", ["plain"], "resolution_html must be a string"),
        )):
            with self.subTest(field=field, value=value):
                invalid = deepcopy(envelope)
                invalid["display"]["refs"][pin][field] = value
                self.render(invalid, f"invalid-resolution-{index}", expected_error=message)

    def test_reader_displays_pinned_claim_strategy_contexts_and_unresolved_evidence(self):
        dataset, envelope = self.reader_paper()
        page = self.render(envelope)
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        exact = [row for row in self.fields(page, context="target:0", field="statement.text")
                 if b'data-reader-detail="item:itm_thm"' in row]
        self.assertEqual(len(exact), 1)
        self.assertIn(b'data-reader-ref="items:itm_thm:1"', exact[0])
        self.assertIn(b"Theorem 1 text", exact[0])
        strategy = self.fields(page, context="strategy", field="proof_idea")
        self.assertEqual(len(strategy), 1)
        self.assertIn(b"<math", strategy[0])
        self.assertNotIn(b"<script>", strategy[0])
        self.assertIn(b"&lt;script&gt;", strategy[0])
        # The lemma has no optional strategy. Only the theorem's saved strategy
        # is exposed, with no authored backfill for the lemma.
        self.assertIn(b'data-reader-detail="item:itm_thm"', strategy[0])
        self.assertIn(b"The final bound is unable to verify.", page)
        apps = dataset["details"]["item:itm_thm"]["reader"]["applications"]
        self.assertEqual(len(apps), 3)
        self.assertFalse(any("use_internal" in edge["primary_use_ids"] for edge in dataset["connections"]))

    def test_blocked_support_is_visible_and_linked_even_when_application_check_is_satisfied(self):
        dataset, envelope = self.support_paper()
        page = self.render(envelope, "support")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        scan = publish._Scan()
        scan.feed(page.decode())
        notices = [row for row in scan.elements if "data-reader-support" in row["attrs"]]
        target = next(row for row in notices if row["attrs"].get("data-reader-detail") == "item:itm_thm"
                      and row["attrs"]["data-reader-support"] == "target:0")
        message = next(row for row in target["children"] if row["tag"] == "p" and
                       any("data-reader-support-message" in child["attrs"] for child in row["children"]))
        self.assertIn("Lemma 1", "".join(message["text"]))
        self.assertIn("private scope", "".join(message["text"]))
        for notice in notices:
            for ancestor in self.ancestors(notice):
                self.assertNotEqual(ancestor["tag"], "template")
                self.assertFalse(ancestor["tag"] == "details" and "open" not in ancestor["attrs"])
        self.assertIn(b'data-reader-support-link="application" data-reader-support-ref="uses:use_lem_thm:1"', page)
        self.assertIn(b'data-reader-support-link="blocking_scope" data-reader-support-ref="scopes:scp_supplier:1"', page)
        for before, after in ((b"The supplier depends on a private scope", b"The supplier has a verified scope"),
                              (b'data-reader-support-code="scope_unavailable"', b'data-reader-support-code="statement_refuted"'),
                              (b'data-reader-support-ref="scopes:scp_supplier:1"', b'data-reader-support-ref="scopes:scp_plain:1"')):
            self.assertEqual(publish.mechanical_acceptance(page.replace(before, after, 1), dataset)["status"], "fail")
        notice_html = {attrs["data-reader-support"]: fragment
                       for attrs, fragment in self.html_spans(page, "data-reader-support")
                       if attrs.get("data-reader-detail") == "item:itm_thm"}
        removed = page.replace(notice_html["target:0"], b"", 1)
        self.assertNotEqual(removed, page)
        self.assertEqual(publish.mechanical_acceptance(removed, dataset)["status"], "fail")
        qualification = re.search(rb'<p[^>]*data-proof-local-qualification>.*?</p>', page)[0]
        altered = page.replace(qualification, qualification.replace(b"supported", b"fully established"), 1)
        self.assertEqual(publish.mechanical_acceptance(altered, dataset)["status"], "fail")

        for context in ("target:0", "application:0"):
            notice = notice_html[context]
            collapsed = page.replace(notice, b"<details><summary>Support context</summary>" + notice + b"</details>", 1)
            self.assertNotEqual(collapsed, page)
            self.assertEqual(publish.mechanical_acceptance(collapsed, dataset)["status"], "fail")
            expanded = collapsed.replace(b"<details><summary>Support context", b"<details open><summary>Support context", 1)
            self.assertEqual(publish.mechanical_acceptance(expanded, dataset)["status"], "pass")

    def test_truncated_support_links_the_last_displayed_requirement(self):
        fixture = cyclic_premise_fixture(self.fixture())
        with fixture.open(write=False) as db:
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="cyclic-reader-test")
        page = self.render(envelope, "cyclic-support")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        scan = publish._Scan()
        scan.feed(page.decode())
        for identity in ("itm_lem", "itm_thm"):
            key = f"item:{identity}"
            explanation = dataset["details"][key]["reader"]["targets"][0]["support_explanation"]
            notice = next(row for row in scan.elements if row["attrs"].get("data-reader-detail") == key
                          and row["attrs"].get("data-reader-support") == "target:0")
            target = explanation["path_refs"][-1]
            pinned = f"{target['collection']}:{target['id']}:{target['version']}"
            self.assertTrue(any(row["attrs"].get("data-reader-support-link") == "target"
                                and row["attrs"].get("data-reader-support-ref") == pinned
                                and any(parent is notice for parent in self.ancestors(row)) for row in scan.elements))

    @staticmethod
    def ancestors(element):
        parent = element["parent"]
        while parent:
            yield parent
            parent = parent["parent"]

    def test_supported_alternative_has_no_target_warning_and_keeps_route_specific_warning(self):
        dataset, envelope = self.support_paper(alternative=True)
        page = self.render(envelope, "alternative")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        self.assertNotIn(b'data-reader-detail="item:itm_thm" data-reader-support="target:0"', page)
        self.assertIn(b'data-reader-detail="item:itm_thm" data-reader-support="application:0"', page)

    def test_math_labels_render_in_pinned_fields_headings_and_links_with_safe_fallback(self):
        fixture = self.fixture().primary()
        label = r'Result $J_\lambda$ on $S$. Literal <script>alert(1)</script>.'
        with fixture.open() as db:
            for identity in ("itm_lem", "itm_thm"):
                row = db.head("items", identity)
                fixture.apply(db, [edit("replace", "items", identity, dict(row.body, label=label), row.version)], *fixture.ITEMS)
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="math-label-test")
        page = self.render(envelope, "math-label")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        labels = [row for row in self.fields(page, field="label") if b':2"' in row]
        self.assertTrue(labels)
        self.assertTrue(all(b"<math" in row and b"<script>" not in row and b"&lt;script&gt;" in row for row in labels))
        results = re.search(rb'<nav class="proof-results".*?</nav>', page, re.S)[0]
        for identity in (b"itm_lem", b"itm_thm"):
            link = re.search(rb'<a\b[^>]*data-reader-node="' + identity + rb'".*?</a>', results, re.S)[0]
            self.assertIn(b"<math", link)
            self.assertIn(b"&lt;script&gt;", link)
            self.assertNotIn(b"<script>", link)
        scan = publish._Scan()
        scan.feed(page.decode())
        headings = [e for e in scan.elements if e["tag"] == "h3" and "proof-detail-heading" in e["attrs"].get("class", "")]
        self.assertTrue(any(any(e["attrs"].get("data-reader-field") == "label"
                                and any(a is h for a in self.ancestors(e))
                                and any(c["tag"] == "span" and "proof-formula" in c["attrs"].get("class", "")
                                        for c in e["children"])
                                for e in scan.elements) for h in headings))
        linked_labels = [e for e in scan.elements if e["tag"] == "span" and e["attrs"].get("data-reader-field") == "label"
                         and e["attrs"].get("data-reader-context", "").endswith((":from", ":to"))]
        self.assertTrue(linked_labels)
        self.assertTrue(all(any(a["tag"] == "a" for a in self.ancestors(e)) for e in linked_labels))
        self.assertIn(b'data-reader-ref="items:itm_lem:1" data-reader-field="statement.text"', page)
        altered = page.replace(labels[0], labels[0].replace(b"Result", b"Wrong result"), 1)
        self.assertEqual(publish.mechanical_acceptance(altered, dataset)["status"], "fail")
        # Python independently verifies marked scientific math and pinned fields,
        # while the JS representation receipt owns Results-rail comparisons.
        changed_math = re.sub(rb'<mi>[^<]+</mi>', b'<mi>Z</mi>', labels[0], count=1)
        self.assertNotEqual(changed_math, labels[0])
        self.assertEqual(publish.mechanical_acceptance(page.replace(labels[0], changed_math, 1), dataset)["status"], "fail")
        changed_pin = re.sub(rb'(data-reader-ref="items:[^:"]+:)2"', rb'\g<1>999"', labels[0], count=1)
        self.assertNotEqual(changed_pin, labels[0])
        self.assertEqual(publish.mechanical_acceptance(page.replace(labels[0], changed_pin, 1), dataset)["status"], "fail")
        for fragments in envelope["display"]["refs"].values():
            fragments.pop("label_html", None)
        fallback = self.render(envelope, "old-label-input")
        fallback_acceptance = publish.mechanical_acceptance(fallback, dataset)
        self.assertEqual(fallback_acceptance["status"], "pass", fallback_acceptance)
        self.assertTrue(any(b"$J_\\lambda$" in row and b"<math" not in row for row in self.fields(fallback, field="label")))
        scope_label = re.search(rb'<span data-proof-scope-target="[^"]+">.*?</span>', fallback, re.S)[0]
        changed_scope = scope_label.replace(b"Result", b"Wrong result", 1)
        self.assertNotEqual(changed_scope, scope_label)
        scope_acceptance = publish.mechanical_acceptance(fallback.replace(scope_label, changed_scope, 1), dataset)
        self.assertEqual(scope_acceptance["status"], "fail")
        self.assertIn("visible audit scope differs from the canonical scope", scope_acceptance["failures"])

    def test_overview_tampering_fails_even_with_intact_hidden_record_copies(self):
        dataset, envelope = self.reader_paper()
        page = self.render(envelope)
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        for context, field in (("strategy", "proof_idea"), ("target:0", "statement.text"),
                               (None, "regime"), (None, "description"), (None, "conditions.0")):
            candidates = self.fields(page, context=context, field=field)
            # Test the selected result's copy, since global summary and selected
            # result intentionally preserve separate copies of finding prose.
            row = next((value for value in candidates if b'data-reader-detail="summary"' not in value), candidates[0])
            with self.subTest(context=context, field=field):
                altered = re.sub(rb'>.*</div>$', b'>Altered text</div>', row, flags=re.S)
                for replacement in (altered, b"", b"<template>" + row + b"</template>"):
                    result = publish.mechanical_acceptance(page.replace(row, replacement, 1), dataset)
                    self.assertEqual(result["status"], "fail", result)
        reasons = [row for row in self.fields(page, field="reason") if b'data-reader-detail="item:itm_thm"' in row]
        self.assertGreaterEqual(len(reasons), 2)
        text_a = re.search(rb'>(.*)</div>$', reasons[0], re.S)[1]
        text_b = re.search(rb'>(.*)</div>$', reasons[1], re.S)[1]
        altered = page.replace(reasons[0], reasons[0].replace(text_a, text_b), 1)
        self.assertEqual(publish.mechanical_acceptance(altered, dataset)["status"], "fail")
        # Correct source markers moving together must still belong to the correct supplier row.
        swapped = page.replace(reasons[0], b"READER_SWAP", 1).replace(reasons[1], reasons[0], 1).replace(b"READER_SWAP", reasons[1], 1)
        self.assertEqual(publish.mechanical_acceptance(swapped, dataset)["status"], "fail")
        wrong_supplier = page.replace(b'data-reader-from="items:itm_step:1"', b'data-reader-from="items:itm_lem:1"', 1)
        self.assertNotEqual(wrong_supplier, page)
        self.assertEqual(publish.mechanical_acceptance(wrong_supplier, dataset)["status"], "fail")
        exact = next(row for row in self.fields(page, context="target:0", field="statement.text")
                     if b'data-reader-detail="item:itm_thm"' in row)
        synopsis = self.fields(page, context="target:0:synopsis", field="statement.text")[0]
        swapped = page.replace(exact, b"READER_SWAP", 1).replace(synopsis, exact, 1).replace(b"READER_SWAP", synopsis, 1)
        self.assertEqual(publish.mechanical_acceptance(swapped, dataset)["status"], "fail")

    def test_older_projection_keeps_saved_statement_and_evidence_without_reader_context(self):
        dataset, envelope = self.reader_paper()
        older = deepcopy(dataset)
        for detail in older["details"].values():
            detail.pop("reader", None)
        envelope["projection"] = older
        page = self.render(envelope, "older")
        self.assertEqual(publish.mechanical_acceptance(page, older)["status"], "pass")
        self.assertIn(b"saved statement and evidence without a separate contextual overview", page)
        self.assertIn(b"This saved text is not asserted to be the exact examined target.", page)
        self.assertFalse(self.fields(page, context="strategy", field="proof_idea"))
        self.assertIn(b'data-record-template="items:itm_thm:2"', page)
        self.assertIn(b"New synopsis, distinct from the exact audited statement.", page)

    def test_historical_inline_application_keeps_its_required_form(self):
        fixture = self.fixture().primary()
        with fixture.open() as db:
            use = db.head("uses", "use_lem_thm")
            application = db.head("application_details", use.id)
            # Model a preserved format-3 body, as in the storage migration tests.
            # Current authoring normalizes this shape into a separate extension.
            body = dict(use.body, **{field: application.body[field]
                        for field in ("group_id", "needed_form", "substitutions")})
            db.begin_immediate()
            revision = db.max_revision() + 1
            db.insert_commit(revision=revision, parent_revision=revision - 1, base_revision=revision - 1,
                request_id="historical_reader_fixture", request_digest=digest(body), receipt={})
            db.insert_version("uses", use.id, use.version + 1, revision, body)
            db.set_head("uses", use.id, use.version + 1)
            db.insert_version("application_details", use.id, application.version + 1, revision, None)
            db.set_head("application_details", use.id, application.version + 1)
            db.commit()
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            envelope = publish.render_input(db, dataset, release=False, source_identity="reader-test")
        page = self.render(envelope, "historical-inline-application")
        acceptance = publish.mechanical_acceptance(page, dataset)
        self.assertEqual(acceptance["status"], "pass", acceptance)
        row = dataset["details"]["item:itm_thm"]["reader"]["applications"][0]
        self.assertEqual(row["application_ref"], row["use_ref"])
        fields = self.fields(page, field="needed_form.text")
        self.assertEqual(len(fields), 2)  # Result card and connection card.
        self.assertTrue(all(b"Lemma 1 text" in field for field in fields))
        self.assertNotIn(b"Recorded summary connection", page)
        missing = page.replace(fields[0], b"", 1)
        self.assertEqual(publish.mechanical_acceptance(missing, dataset)["status"], "fail")

    def test_parts_keep_their_own_labels_statements_and_assessments(self):
        dataset, envelope = self.reader_paper(with_parts=True)
        page = self.render(envelope, "parts")
        self.assertEqual(publish.mechanical_acceptance(page, dataset)["status"], "pass")
        self.assertIn(b'>Statement selected for review</p>', page)
        self.assertIn(b'>Saved statement or synopsis</p>', page)
        self.assertIn(b'<h4>Part or target: ', page)
        targets = dataset["details"]["item:itm_thm"]["reader"]["targets"]
        self.assertEqual([row["target_ref"]["id"] for row in targets], ["itm_thm", "prt_one", "prt_two"])
        self.assertEqual([row["exact_state"] for row in targets[1:]], ["missing", "missing"])
        labels = [self.fields(page, context=f"target:{i}", field="label")[0] for i in (1, 2)]
        swapped = page.replace(labels[0], b"READER_SWAP", 1).replace(labels[1], labels[0], 1).replace(b"READER_SWAP", labels[1], 1)
        self.assertEqual(publish.mechanical_acceptance(swapped, dataset)["status"], "fail")
