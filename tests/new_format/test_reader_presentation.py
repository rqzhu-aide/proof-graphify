"""Saved findings remain readable while scope and explicit history are disclosed."""
from copy import deepcopy
import json
import shutil
import subprocess

import support
from paper_core import projection, publish


class ReaderPresentationTests(support.TempCase):
    @staticmethod
    def ancestors(element):
        while element["parent"]:
            element = element["parent"]
            yield element

    @staticmethod
    def text(element):
        return "".join(element["text"]).strip()

    def within(self, element, ancestor):
        return any(parent is ancestor for parent in self.ancestors(element))

    def paper(self, findings=(), *, exclusions=False, finding_target=None, ratings=None, formulas=None):
        self._paper_number = getattr(self, "_paper_number", 0) + 1
        fixture = self.fixture(f"paper_{self._paper_number}", coherent=True,
                               title="Synthetic presentation test").primary()
        with fixture.open() as db:
            if exclusions:
                audit = db.head("audits", fixture.audit_id)
                fixture.apply(db, [support.edit("replace", "audits", audit.id, dict(audit.body,
                    exclusions=[{"target": support.R("items", "itm_lem"), "source_anchor_ids": [],
                                 "reason": "Synthetic excluded lemma", "consequence": "Lemma outside requested work"}]),
                    audit.version)], mode="primary")
            edits = []
            for identity, lifecycle, category in findings:
                default_target = finding_target or support.R("groups", "grp_thm")
                target, severity = (ratings or {}).get(identity, (default_target, None))
                formula = (formulas or {}).get(identity, "")
                edits.append(support.edit("create", "findings", identity, {
                    "audit_id": fixture.audit_id, "target": target,
                    **({"severity": severity} if severity else {}),
                    "category": category, "lifecycle": lifecycle,
                    "description": f"Complete description for {identity}: the saved transition needs justification.{formula}",
                    "impact_reason": f"Complete impact for {identity}: the claimed bound depends on this transition.",
                    "evidence_refs": ["anc_thm_proof"], "check_refs": [], "affected_uses": [],
                    "resolution": "Saved correction." if lifecycle == "resolved" else None}))
            if edits:
                fixture.apply(db, edits, *fixture.ITEMS)
            dataset = projection.build_projection(db, audit_id=fixture.audit_id)
            # Older saved reader payloads may include explicit historical findings.
            # Use the real accepted record pins to exercise that supported presentation.
            pins = {row["ref"]["id"]: row["ref"] for row in dataset["records"]
                    if row["ref"]["collection"] == "findings"}
            dataset["details"]["item:itm_thm"]["reader"]["finding_refs"] = [
                pins[identity] for identity in dataset["summary"]["findings"]["refs"]]
            envelope = publish.render_input(db, dataset, release=False, source_identity="presentation-test")
        return envelope

    def render(self, envelope):
        node = shutil.which("node")
        if not node:
            self.skipTest("shared Node is unavailable")
        untouched = deepcopy(envelope)
        source, output = self.path("input.json"), self.path("report.html")
        source.write_text(json.dumps(envelope), encoding="utf-8")
        result = subprocess.run([node, str(support.CORE / "renderer/render_projection.mjs"), str(source), str(output)],
                                capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        receipt = json.loads(result.stdout)
        self.assertEqual(receipt["representation"]["status"], "pass")
        page = output.read_bytes()
        self.assertEqual(publish.mechanical_acceptance(page, envelope["projection"], build=envelope["build"])["failures"], [])
        self.assertEqual(envelope, untouched)
        scan = publish._Scan()
        scan.feed(page.decode("utf-8"))
        return scan

    def cards(self, scan, detail):
        return [row for row in scan.elements if "data-issue-ref" in row["attrs"]
                and any(field["attrs"].get("data-reader-detail") == detail for field in scan.elements
                        if field["attrs"].get("data-reader-field") == "description" and self.within(field, row))]

    def check_fields(self, scan, card, *, detail, index, folded):
        identity = card["attrs"]["data-issue-ref"]
        fields = [row for row in scan.elements if self.within(row, card)
                  and row["attrs"].get("data-reader-field") in ("description", "impact_reason")]
        self.assertEqual(len(fields), 2)
        for field in fields:
            self.assertEqual(field["attrs"]["data-reader-detail"], detail)
            self.assertEqual(field["attrs"]["data-reader-context"], f"finding:{index}")
            self.assertEqual(field["attrs"]["data-reader-ref"], f"findings:{identity}:1")
            expected = (f"Complete description for {identity}: the saved transition needs justification."
                        if field["attrs"]["data-reader-field"] == "description" else
                        f"Complete impact for {identity}: the claimed bound depends on this transition.")
            self.assertEqual(self.text(field), expected)
            details = [a for a in self.ancestors(field) if a["tag"] == "details" and self.within(a, card)]
            self.assertEqual(bool(details), folded)
        links = [row for row in scan.elements if row["tag"] == "a" and self.within(row, card)]
        self.assertTrue(any(row["attrs"].get("data-jump-record") == f"findings:{identity}:1" for row in links))

    def test_mixed_findings_keep_original_field_indices_and_explicit_history(self):
        envelope = self.paper([("fnd_a_history", "resolved", "proof_gap"),
                               ("fnd_b_unrated", "open", "proof_gap"),
                               ("fnd_c_unresolved", "open", "inconclusive")])
        original = envelope["projection"]["summary"]["findings"]["refs"]
        self.assertEqual(original, ["fnd_a_history", "fnd_b_unrated", "fnd_c_unresolved"])
        scan = self.render(envelope)
        scope_details = next(e for e in scan.elements if "data-proof-summary-details" in e["attrs"])
        for detail in ("summary", "item:itm_thm"):
            cards = self.cards(scan, detail)
            self.assertEqual([c["attrs"]["data-issue-ref"] for c in cards], [original[2], original[1], original[0]])
            for card in cards:
                identity = card["attrs"]["data-issue-ref"]
                historical = identity == original[0]
                self.check_fields(scan, card, detail=detail, index=original.index(identity), folded=historical)
                self.assertFalse(self.within(card, scope_details))
                if detail == "summary":
                    self.assertLess(scan.elements.index(card), scan.elements.index(scope_details))
                history = [a for a in self.ancestors(card) if "data-proof-finding-history" in a["attrs"]]
                self.assertEqual(bool(history), historical)
                if history:
                    self.assertNotIn("open", history[0]["attrs"])
                    self.assertEqual(self.text(history[0]["children"][0]), "Earlier findings")
                else:
                    self.assertTrue(any("proof-issue-qualification" in e["attrs"].get("class", "")
                                        and self.within(e, card) for e in scan.elements))

    def test_missing_display_metadata_keeps_saved_finding_prose_outside_history(self):
        envelope = self.paper([("fnd_unknown", "open", "proof_gap")])
        envelope["projection"].pop("finding_displays")
        envelope["projection"]["summary"]["findings"].pop("current_by_review_status")
        scan = self.render(envelope)
        findings = next(e for e in scan.elements if "data-proof-findings" in e["attrs"])
        self.assertEqual(self.text(findings["children"][0]), "Findings 1 open")
        self.assertFalse(any("data-proof-finding-history" in e["attrs"] for e in scan.elements))
        for detail in ("summary", "item:itm_thm"):
            cards = self.cards(scan, detail)
            self.assertEqual(len(cards), 1)
            self.check_fields(scan, cards[0], detail=detail, index=0, folded=False)
            self.assertNotIn("data-review-status", cards[0]["attrs"])
        del envelope["projection"]["summary"]["findings"]["open"]
        scan = self.render(envelope)
        findings = next(e for e in scan.elements if "data-proof-findings" in e["attrs"])
        self.assertEqual(self.text(findings["children"][0]), "Findings")

    def test_reordered_finding_cards_keep_pins_prepared_math_and_ties(self):
        identities = ["fnd_a_minor", "fnd_b_severe", "fnd_c_moderate", "fnd_d_severe"]
        severity = ["minor", "severe", "moderate", "severe"]
        formulas = dict(zip(identities, (r" $x_a$.", r" $y_b$.", r" $z_c$.", r" $w_d$.")))
        ratings = {identity: (support.R("items", "itm_thm"), status) for identity, status in zip(identities, severity)}
        envelope = self.paper([(identity, "open", "proof_gap") for identity in identities],
                              ratings=ratings, formulas=formulas)
        projection = envelope["projection"]
        original = projection["summary"]["findings"]["refs"]
        original.reverse()
        projection["details"]["item:itm_thm"]["reader"]["finding_refs"].reverse()
        self.assertEqual(original, list(reversed(identities)))
        scan = self.render(envelope)
        for detail in ("summary", "item:itm_thm"):
            cards = self.cards(scan, detail)
            self.assertEqual([card["attrs"]["data-issue-ref"] for card in cards],
                             ["fnd_d_severe", "fnd_b_severe", "fnd_c_moderate", "fnd_a_minor"])
            for card in cards:
                identity = card["attrs"]["data-issue-ref"]
                field = next(e for e in scan.elements if self.within(e, card)
                             and e["attrs"].get("data-reader-field") == "description")
                self.assertEqual(field["attrs"]["data-reader-context"], f"finding:{original.index(identity)}")
                self.assertEqual(field["attrs"]["data-reader-ref"], f"findings:{identity}:1")
                annotation = next(e for e in scan.elements if e["tag"] == "annotation" and self.within(e, field))
                self.assertEqual(self.text(annotation), formulas[identity].split("$")[1])

    def test_opening_assessment_shows_qualification_and_keeps_review_provenance_disclosed(self):
        envelope = self.paper()
        detail = envelope["projection"]["details"]["item:itm_thm"]
        assessment = detail["reader"]["targets"][0]["assessment"]
        assessment["explanation"] = "Saved logical outcome and its exact qualification."
        assessment["availability"], assessment["local_label"] = "conditional", "supported"
        assessment["review_display"] = {"status": "minor", "unrated_count": 0, "finding_refs": [],
                                        "explanation": "A minor finding remains disputed and exact support is unresolved."}
        node = next(row for row in envelope["projection"]["nodes"] if row["id"] == "itm_thm")
        node["assessment"] = deepcopy(assessment)
        scan = self.render(envelope)
        context = next(e for e in scan.elements if e["attrs"].get("data-reader-detail") == "item:itm_thm"
                       and e["attrs"].get("data-reader-assessment") == "target:0")
        derived = next(e for e in scan.elements if self.within(e, context)
                       and "proof-review-explanation" in e["attrs"].get("class", ""))
        self.assertEqual(self.text(derived), assessment["review_display"]["explanation"])
        self.assertFalse(any(a["tag"] == "details" for a in self.ancestors(derived)))
        saved = next(e for e in scan.elements if self.within(e, context)
                     and "proof-assessment-text" in e["attrs"].get("class", ""))
        self.assertFalse(any(a["tag"] == "details" for a in self.ancestors(saved)))
        self.assertEqual(self.text(saved), assessment["explanation"])
        availability = next(e for e in scan.elements if self.within(e, context)
                            and "proof-availability" in e["attrs"].get("class", ""))
        self.assertTrue(any(a["tag"] == "details" for a in self.ancestors(availability)))
        qualification = next(e for e in scan.elements if self.within(e, context)
                             and "data-proof-local-qualification" in e["attrs"])
        self.assertFalse(any(a["tag"] == "details" for a in self.ancestors(qualification)))
        self.assertIn("Support for the exact target depends on the stated conditions.", self.text(qualification))
        disclosure = next(e for e in scan.elements if self.within(e, context) and e["tag"] == "details"
                          and self.text(e["children"][0]) == "Assessment details")
        self.assertNotIn("open", disclosure["attrs"])
        self.assertIn("Independent review:", self.text(disclosure))

        assessment["explanation"] = assessment["review_display"]["explanation"]
        node["assessment"] = deepcopy(assessment)
        shared = self.render(envelope)
        rows = [e for e in shared.elements if e["attrs"].get("class", "")
                == "proof-review-explanation proof-assessment-text"]
        self.assertTrue(rows)
        self.assertTrue(all(not any(a["tag"] == "details" for a in self.ancestors(row)) for row in rows))

        del assessment["availability"]
        node["assessment"] = deepcopy(assessment)
        legacy = self.render(envelope)
        legacy_context = next(e for e in legacy.elements if e["attrs"].get("data-reader-detail") == "item:itm_thm"
                              and e["attrs"].get("data-reader-assessment") == "target:0")
        self.assertFalse(any("data-proof-local-qualification" in e["attrs"] and self.within(e, legacy_context)
                             for e in legacy.elements))

    def test_opening_rating_names_only_current_findings_that_supply_the_badge(self):
        findings = [("fnd_direct", "open", "proof_gap"), ("fnd_related", "open", "proof_gap")]
        for related_rating, expected in (
            ("minor", "Rating applies to “Theorem 1”"),
            ("moderate", "Findings on selected statements or proofs and related material"),
            ("severe", "Rating applies to “joint inference for Theorem 1”"),
            (None, "Assessed material"),
        ):
            with self.subTest(related_rating):
                envelope = self.paper(findings, ratings={
                    "fnd_direct": (support.R("items", "itm_thm"), "moderate"),
                    "fnd_related": (support.R("groups", "grp_thm"), related_rating or "moderate"),
                })
                if related_rating is None:
                    del envelope["projection"]["finding_displays"]["fnd_related"]
                    envelope["projection"]["summary"]["findings"].pop("current_by_review_status")
                scan = self.render(envelope)
                owner = next(e for e in scan.elements if e["attrs"].get("data-proof-owner-node") == "itm_thm")
                scopes = [e for e in scan.elements if self.within(e, owner)
                          and "proof-assessment-scope" in e["attrs"].get("class", "")]
                self.assertEqual([self.text(e) for e in scopes], [expected])
                self.assertFalse(any(a["tag"] == "details" for a in self.ancestors(scopes[0])))
                badges = [a for a in self.ancestors(scopes[0]) if "data-review-status" in a["attrs"]]
                self.assertEqual(badges[0]["attrs"]["data-review-status"],
                                 "severe" if related_rating == "severe" else "moderate")

    def test_owner_heading_is_the_marked_target_and_source_origin_moves_only_once(self):
        envelope = self.paper()
        scan = self.render(envelope)
        owner = next(e for e in scan.elements if e["attrs"].get("data-proof-owner-node") == "itm_thm")
        headings = [e for e in scan.elements if self.within(e, owner) and e["tag"] == "h3"
                    and "proof-detail-heading" in e["attrs"].get("class", "")]
        self.assertEqual(len(headings), 1)
        self.assertTrue(any(a["attrs"].get("data-reader-target") == "0" for a in self.ancestors(headings[0])))
        self.assertTrue(any(e["attrs"].get("data-reader-context") == "target:0"
                            and e["attrs"].get("data-reader-field") == "label"
                            and self.within(e, headings[0]) for e in scan.elements))
        origins = [e for e in scan.elements if e["attrs"].get("data-reader-detail") == "item:itm_thm"
                   and e["attrs"].get("data-reader-field") == "origin"]
        self.assertTrue(origins)
        for origin in origins:
            if self.text(origin) == "source":
                self.assertTrue(any(a["tag"] == "details" and "Argument structure and local proof contexts"
                                    in self.text(a) for a in self.ancestors(origin)))

    def test_finding_owner_link_is_removed_only_in_its_result_card(self):
        envelope = self.paper([("fnd_owner", "open", "proof_gap")],
                              finding_target=support.R("items", "itm_thm"))
        scan = self.render(envelope)
        for detail in ("summary", "item:itm_thm"):
            card = self.cards(scan, detail)[0]
            head = next(e for e in scan.elements if self.within(e, card)
                        and "proof-issue-head" in e["attrs"].get("class", ""))
            links = [e for e in scan.elements if e["tag"] == "a" and self.within(e, head)]
            self.assertEqual(len(links), int(detail == "summary"))

    def test_historical_only_and_empty_findings_have_distinct_empty_states(self):
        for historical in (True, False):
            with self.subTest(historical=historical):
                envelope = self.paper([("fnd_history", "resolved", "proof_gap")] if historical else [])
                scan = self.render(envelope)
                summary = next(e for e in scan.elements if e["attrs"].get("id") == "proof-summary")
                self.assertEqual("No findings listed." in self.text(summary), not historical)
                for detail in ("summary", "item:itm_thm"):
                    cards = self.cards(scan, detail)
                    self.assertEqual(len(cards), int(historical))
                    if historical:
                        self.check_fields(scan, cards[0], detail=detail, index=0, folded=True)
                        history = next(a for a in self.ancestors(cards[0]) if "data-proof-finding-history" in a["attrs"])
                        self.assertNotIn("open", history["attrs"])

    def test_focused_scope_reports_exact_exclusion_count_without_duplicate_markers(self):
        envelope = self.paper(exclusions=True)
        scan = self.render(envelope)
        compact = next(e for e in scan.elements if "data-reader-declared-scope" in e["attrs"])
        self.assertEqual(self.text(compact), "Requested scope: Focused. Recorded exclusions: 1. See Scope and review details below.")
        details = [e for e in scan.elements if "data-proof-summary-details" in e["attrs"]]
        self.assertEqual(len(details), 1)
        self.assertNotIn("open", details[0]["attrs"])
        self.assertFalse(self.within(compact, details[0]))
        mode = [e for e in scan.elements if "data-proof-scope-mode" in e["attrs"]]
        self.assertEqual(len(mode), 1)
        self.assertEqual(self.text(mode[0]), "focused")
        self.assertTrue(self.within(mode[0], details[0]))
        exclusions = [e for e in scan.elements if e["attrs"].get("data-proof-fact", "").startswith("exclusion.")]
        self.assertEqual(len(exclusions), 1)
        self.assertTrue(self.within(exclusions[0], details[0]))
        self.assertIn("Synthetic excluded lemma", self.text(exclusions[0]))
        self.assertIn("Lemma outside requested work", self.text(exclusions[0]))
