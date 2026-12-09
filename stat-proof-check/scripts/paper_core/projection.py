"""Reader projection (implementation-handoff 7): one deterministic drawing dataset per snapshot.

The projection separates the canonical dataset from drawing data. Nodes are major items, connections
join ordered pairs of distinct major owners through recorded uses, and every displayed status comes
from ``assessment.reduce`` over the explicit obligation set. No independent correctness value is
authored here, and the renderer draws the result without a second color policy.
"""
from __future__ import annotations

import hashlib
from collections import Counter, OrderedDict, defaultdict, deque

from . import PROJECTION_VERSION
from .assessment import PROOF_CHECK_KINDS, PROOF_KINDS, ROLES, _triage_assessment, derive_full, key_of, pinned_of, reduce, ref_of
from .canonical import compact_json
from .contract import INTERMEDIATE_KINDS, MAJOR_KINDS
from .errors import InvalidRequest
from .storage import Database, Record

INDICATOR_RANK = {"not_required": 0, "complete": 1, "pending": 2, "compromised": 3, "disputed": 4}
PROOF_RECORD_COLLECTIONS = ("items", "parts", "arguments", "groups", "uses", "scopes", "coverage",
                            "target_specs", "application_details", "connection_refinements", "proof_boundaries")
SECTION_ORDER = ("statement", "premises", "applications", "derivations", "composition", "coverage",
                 "findings", "sources", "review", "limitations")
SECTION_TITLES = {
    "statement": "Statement",
    "premises": "Premises and scope",
    "applications": "Applications",
    "derivations": "Intermediate derivations",
    "composition": "Final composition",
    "coverage": "Proof coverage",
    "findings": "Findings and repairs",
    "sources": "Source anchors",
    "review": "Independent review",
    "limitations": "Source limitations",
}
OUTSIDE_SCOPE = {"state": "gray", "label": "outside scope",
                 "explanation": "this result is outside the audit scope and appears as a neighbor of an audited result",
                 "check_refs": [], "finding_refs": [], "missing_obligation_ids": [],
                 "independent_review": "not_required"}


def connection_id(from_major: str, to_major: str) -> str:
    """``conn_`` plus the SHA-256 of the compact JSON pair ``[source_major_id,target_major_id]``."""
    payload = compact_json([from_major, to_major]).encode("utf-8")
    return "conn_" + hashlib.sha256(payload).hexdigest()


def _unpinned(ref) -> dict:
    return {"collection": ref["collection"], "id": ref["id"]}


def _pin_key(ref) -> tuple:
    return (ref["collection"], ref["id"], ref["version"])


def _ids(refs) -> list:
    out = []
    for ref in refs:
        if ref["id"] not in out:
            out.append(ref["id"])
    return out


def public_assessment(assessment: dict) -> dict:
    """Projection assessment: pinned check refs, finding IDs and explicit missing obligations."""
    return {"state": assessment["state"], "label": assessment["label"], "explanation": assessment["explanation"],
            "check_refs": [dict(r) for r in assessment["check_refs"]],
            "finding_refs": _ids(assessment["finding_refs"]),
            "missing_obligation_ids": list(assessment["missing_obligation_ids"]),
            "independent_review": assessment["independent_review"],
            **{key: assessment[key] for key in ("availability", "local_state", "local_label", "review_display") if key in assessment}}


def factual_summary(derivation, result):
    """Snapshot facts shared by status and HTML; no authored completion narrative."""
    from .work import record_label
    snap, audit = derivation.snap, derivation.audit
    def named(ref):
        return {"ref": dict(ref), "label": record_label(snap, ref)}

    checks = {"current_complete": 0, "draft": 0, "needs_review": 0,
              "historical_complete": 0, "superseded": 0}
    for info in result["judgments"].values():
        if info["superseded"]:
            checks["superseded"] += 1
        elif info["state"] == "draft":
            checks["draft"] += 1
        elif info["freshness"] == "current":
            checks["current_complete"] += 1
        elif info["freshness"] == "historical":
            checks["historical_complete"] += 1
        else:
            checks["needs_review"] += 1
    outcomes, effective_outcomes = Counter(), Counter()
    reviewers = {role: set() for role in ("primary", "independent")}

    def collect_reviewers(obligation, refs, *, successors=False):
        for ref in refs:
            if ref["collection"] != "checks":
                continue
            check = snap.get(ref)
            if check is None or check.version != ref["version"]:
                continue
            body = check.body
            role = body["role"]
            if audit is None or body["audit_id"] != audit.id or role not in reviewers \
                    or body["target"] != obligation["target"] or body["kind"] != obligation["kind"] \
                    or (not successors and role != obligation["role"]):
                continue
            info = derivation.judgment_info(check)
            if info["state"] != "complete" or info["freshness"] != "current" or info["superseded"]:
                continue
            identity = body.get("reviewer")
            if not identity:
                response = derivation.responses.get(body.get("response_id"))
                if response is not None and response.body["audit_id"] == audit.id \
                        and response.body["state"] == "accepted":
                    identity = response.body.get("reviewer")
            if identity:
                reviewers[role].add(identity)

    groups = {} if audit is not None and result.get("analysis_complete", False) else None
    for obligation in result["obligations"]:
        if not obligation["required"]:
            continue
        constituent = derivation.constituents[obligation["id"]]
        if obligation["role"] in reviewers:
            collect_reviewers(obligation, constituent["check_refs"])
        if groups is not None:
            key = (obligation["role"], obligation["kind"])
            row = groups.setdefault(key, {"role": key[0], "kind": key[1],
                                          "required": 0, "completed": 0, "unfinished": 0})
            row["required"] += 1
            row["completed" if obligation["satisfied"] else "unfinished"] += 1
        if obligation["role"] == "primary" and obligation["kind"] in PROOF_CHECK_KINDS \
                and obligation["state"] == "complete" and obligation["freshness"] == "current":
            outcomes[obligation["outcome"]] += 1
            effective = derivation._effective_constituent(constituent)
            effective_outcomes[effective["outcome"]] += 1
            if effective is not constituent:
                collect_reviewers(obligation, effective["check_refs"], successors=True)
    obligation_groups = None if groups is None else [groups[key] for key in
        sorted(groups, key=lambda key: (ROLES.index(key[0]), key[1]))]
    statements = []
    source_ids, anchors = set(), set()
    for ref in result["statements"]:
        row = named(ref)
        row["kind"] = snap.kind_of(ref)
        row["availability"] = result["assessments"].get(key_of(ref), {}).get("availability", "conditional")
        row["scope_id"] = snap.exact_scope(ref)
        statements.append(row)
        record = snap.get(ref)
        anchors.update(p["anchor_id"] for p in record.body.get("passages", []))
        spec = snap.target_spec(ref)
        if spec:
            anchors.update(spec.body["evidence_refs"])
        for key in result["route_records"].get(key_of(ref), []):
            collection, identity = key.split(":", 1)
            route_record = snap.live(collection, identity)
            if route_record:
                anchors.update(route_record.body.get("evidence_refs", []))
    for identity in anchors:
        anchor = snap.live("anchors", identity)
        if anchor:
            source_ids.add(anchor.body["source_id"])
    source_limits = []
    for ref in result["source_limits"]:
        record = snap.get(ref)
        if record:
            source = snap.live("sources", record.body["source_id"])
            source_limits.append({**named(ref), "source_path": source.body["path"] if source else None,
                                  "description": record.body["description"]})
            source_ids.add(record.body["source_id"])
    for source in snap.all("sources"):
        if source.body.get("limitation") and (source.id in source_ids or result["mode"] in ("full", "overview")):
            source_limits.append({**named(ref_of(source)), "source_path": source.body["path"],
                                  "description": source.body["limitation"]})
    unresolved_external = [row for row in statements if row["availability"] != "available"
                           and snap.kind_of(row["ref"]) == "external_result"]
    indicators = Counter(result["independent"].values())
    required = bool(audit and audit.body["independent_required"])
    state = max(indicators, key=lambda value: INDICATOR_RANK[value]) if indicators else \
        "pending" if required else "not_required"
    review_explanation = "Independent review: " + state.replace("_", " ") + "."
    if required and not any(row["kind"] in PROOF_KINDS for row in statements):
        review_explanation = "Independent review is configured, but no eligible result targets are currently in scope."
    else:
        limitations = dict.fromkeys(c["evidence_limitation"] for c in result["constituents"].values()
            if c["role"] in ("independent", "coordinator") and c.get("evidence_limitation"))
        if limitations:
            review_explanation += " " + "; ".join(limitations) + "."
    qualification = snap.live("qualifications", audit.body["qualification_id"]) \
        if audit and audit.body["qualification_id"] else None
    exposures = Counter(r.body["exposure"] for r in derivation.responses.values()
                        if audit is not None and r.body["audit_id"] == audit.id)
    exclusions = []
    for entry in result["scope"]["exclusions"]:
        exclusions.append({**entry, "label": record_label(snap, entry["target"]) if entry.get("target") else
                            "; ".join(record_label(snap, {"collection": "anchors", "id": aid})
                                      for aid in entry["source_anchor_ids"])})
    return {"revision": result["revision"], "audit_id": result["audit_id"],
            "process_complete": result["progress"]["process_complete"],
            "scope": {"mode": result["mode"], "requested": [named(ref) for ref in result["scope"]["target_refs"]],
                      "exclusions": exclusions, "closure_statement_count": len(statements),
                      **({"explanation": "Full audit includes all registered major items and their required supporting "
                                         "material, subject to recorded exclusions. The explicit target list need not "
                                         "enumerate the full audit scope."}
                         if result["mode"] == "full" else {})},
            "work": {**result["progress"], "checks": checks, "obligation_groups": obligation_groups,
                     "current_primary_outcomes": {outcome: outcomes[outcome] for outcome in
                                                  ("supported", "gap", "refuted", "inconclusive")},
                     "current_effective_outcomes": {outcome: effective_outcomes[outcome] for outcome in
                                                    ("supported", "gap", "refuted", "inconclusive")}},
            "statement_support": {"counts": {value: sum(row["availability"] == value for row in statements)
                                                for value in ("available", "conditional", "unavailable")},
                                  "unresolved": [row for row in statements if row["availability"] != "available"]},
            "source_limits": source_limits, "unresolved_external_sources": unresolved_external,
            "independent_review": {"required": required, "state": state, "statement_counts": dict(indicators),
                                   "explanation": review_explanation,
                                   "reviewer_context": {role: {"items": sorted(identities)[:3],
                                                               "total": len(identities)}
                                                        for role, identities in reviewers.items()},
                                   "response_exposures": dict(exposures),
                                   "qualification_limitations": [] if qualification is None else qualification.body["limitations"]}}


def _dedupe_constituents(constituents: list) -> list:
    out, seen = [], set()
    for c in constituents:
        oid = c.get("obligation_id")
        if oid is None:
            out.append(c)
        elif oid not in seen:
            seen.add(oid)
            out.append(c)
    return out


class _Detail:
    """Sections of one reader detail; records added here are registered with the projector."""

    def __init__(self, projector, key: str):
        self.projector = projector
        self.key = key
        self.sections: dict = {}
        self._seen: dict = {}
        self.reader = None

    def add(self, kind: str, records=(), obligations=(), note=None):
        section = self.sections.get(kind)
        if section is None:
            section = {"key": kind, "title": SECTION_TITLES[kind], "kind": kind, "record_refs": [],
                       "obligation_ids": [], "note": note}
            self.sections[kind] = section
            self._seen[kind] = (set(), set())
        elif note and not section["note"]:
            section["note"] = note
        seen_records, seen_obligations = self._seen[kind]
        for record in records:
            if record is None:
                continue
            key = (record.collection, record.id, record.version)
            if key not in seen_records:
                seen_records.add(key)
                section["record_refs"].append(pinned_of(record))
                self.projector.register(record)
        for oid in obligations:
            if oid is not None and oid not in seen_obligations and oid in self.projector.obligation_index:
                seen_obligations.add(oid)
                section["obligation_ids"].append(oid)

    def build(self) -> dict:
        ordered = [self.sections[k] for k in SECTION_ORDER if k in self.sections]
        ordered = [s for s in ordered if s["record_refs"] or s["obligation_ids"] or s["note"]]
        refs, seen = [], set()
        for section in ordered:
            for ref in section["record_refs"]:
                key = _pin_key(ref)
                if key not in seen:
                    seen.add(key)
                    refs.append(dict(ref))
        result = {"record_refs": refs, "sections": ordered}
        if self.reader is not None:
            result["reader"] = self.reader
        return result


class _Projector:
    def __init__(self, db: Database, derivation, result: dict):
        self.db = db
        self.d = derivation
        self.snap = derivation.snap
        self.A = result
        self.overview = derivation.audit is None
        self.records: dict = OrderedDict()
        self._historical_records = {}
        self._reader_scopes = {}
        self.problems: list = []
        self.obligation_index = {o["id"]: o for o in result["obligations"]}
        self.outgoing = defaultdict(list)
        for use in sorted(self.snap.all("uses"), key=lambda r: r.id):
            self.outgoing[key_of(use.body["from"])].append(use)
        self.refinements_by_use = defaultdict(list)
        for refinement in sorted(self.snap.all("connection_refinements"), key=lambda r: r.id):
            self.refinements_by_use[refinement.body["summary_use_id"]].append(refinement)
        self.repairs_by_finding = defaultdict(list)
        for repair in sorted(self.snap.all("repairs"), key=lambda r: r.id):
            self.repairs_by_finding[repair.body["finding_id"]].append(repair)
        self.reuse_by_check = defaultdict(list)
        for decision in sorted(self.snap.all("reuse_decisions"), key=lambda r: r.id):
            self.reuse_by_check[decision.body["check_ref"]["id"]].append(decision)
        self.issues_by_anchor = defaultdict(list)
        self.issues_by_source = defaultdict(list)
        for issue in sorted(self.snap.all("source_issues"), key=lambda r: r.id):
            if issue.body["anchor_id"] is not None:
                self.issues_by_anchor[issue.body["anchor_id"]].append(issue)
            else:
                self.issues_by_source[issue.body["source_id"]].append(issue)

    # -- record registry -----------------------------------------------------
    def register(self, record: Record):
        key = (record.collection, record.id, record.version)
        if key not in self.records:
            self.records[key] = record

    def register_pinned(self, ref: dict):
        key = _pin_key(ref)
        if key in self.records:
            return
        record = self.pinned_record(ref)
        if record is None or record.body is None:
            self.problems.append(f"pinned reference {ref['collection']}:{ref['id']}:{ref['version']} has no stored body")
            return
        self.records[key] = record

    def pinned_record(self, ref):
        record = self.snap.get(ref)
        if record is not None and record.version == ref["version"]:
            return record
        key = _pin_key(ref)
        if key not in self._historical_records:
            self._historical_records[key] = self.db.version(*key)
        return self._historical_records[key]

    # -- lookups ---------------------------------------------------------------
    def obligations_for(self, ref, *, roles=None, kinds=None) -> list:
        out = []
        for oid in self.A["by_target"].get(key_of(ref), []):
            obligation = self.obligation_index[oid]
            if roles is not None and obligation["role"] not in roles:
                continue
            if kinds is not None and obligation["kind"] not in kinds:
                continue
            out.append(oid)
        return out

    def checks_for(self, ref, *, roles=None) -> list:
        checks = self.d.checks_by_target.get(key_of(ref), [])
        if roles is not None:
            checks = [c for c in checks if c.body["role"] in roles]
        return sorted(checks, key=lambda r: r.id)

    def findings_for(self, keys, use_ids=()) -> list:
        found = {}
        for key in keys:
            for finding in self.d.findings_by_target.get(key, []):
                found[finding.id] = finding
        for use_id in use_ids:
            for finding in self.d.findings_by_use.get(use_id, []):
                found[finding.id] = finding
        return [found[k] for k in sorted(found)]

    def anchors_of(self, records) -> list:
        ids = []
        for record in records:
            body = record.body
            for passage in body.get("passages", []) or []:
                ids.append(passage["anchor_id"])
            for anchor_id in body.get("evidence_refs", []) or []:
                ids.append(anchor_id)
            if record.collection == "coverage":
                ids.append(body["anchor_id"])
            if record.collection == "proof_boundaries":
                ids.extend(ref["id"] for ref in body["anchor_refs"])
        anchors, seen = [], set()
        for anchor_id in ids:
            if anchor_id in seen:
                continue
            seen.add(anchor_id)
            anchor = self.snap.live("anchors", anchor_id)
            if anchor is not None:
                anchors.append(anchor)
        return sorted(anchors, key=lambda r: r.id)

    def scope_chain(self, scope_id) -> list:
        out, seen = [], set()
        while scope_id is not None and scope_id not in seen:
            seen.add(scope_id)
            scope = self.snap.live("scopes", scope_id)
            if scope is None:
                break
            out.append(scope)
            scope_id = scope.body["parent_id"]
        return out

    def constituents_for_use(self, use: Record) -> list:
        if self.snap.live("application_details", use.id) is None:
            return []
        return self.d.use_constituents(use)

    def constituents_for_group(self, group: Record) -> list:
        return self.d.group_constituents(group, with_uses=False)

    def finalized_use_assessment(self, use: Record) -> dict:
        return self.A["assessments"].get(key_of(ref_of(use))) or self.d.use_assessment(use)

    def examined_aggregate(self, value: dict, constituents: list, boundary_uses: list) -> dict:
        """Retain exact examination annotations without changing the reduced judgment."""
        if value["state"] != "gray" or value["label"] != "unassessed":
            return value
        if any(refinement.body["state"] != "registered" for use in boundary_uses
               for refinement in self.refinements_by_use.get(use.id, ())):
            return value
        examined = None
        for constituent in constituents:
            if constituent.get("role", "primary") != "primary":
                continue
            # A gray/unassessed reduction has no substantive primary constituent.
            target = constituent.get("target")
            exact = self.A["assessments"].get(key_of(target)) if target else None
            if not exact or exact["state"] != "gray" or exact["label"] != "examined in proof":
                return value
            examined = exact
        if examined is None:
            return value
        result = dict(value, label=examined["label"], explanation=examined["explanation"])
        if result.get("local_state") == "gray" and result.get("local_label") == "unassessed":
            result["local_label"] = examined["label"]
        return result

    # -- node set --------------------------------------------------------------
    def scoped_majors(self) -> dict:
        majors = OrderedDict()
        for ref in self.A["statements"]:
            major = self.snap.major_of(ref)
            if major is not None:
                majors.setdefault(major.id, major)
        return majors

    def node_set(self) -> tuple:
        if self.overview:
            items = [r for r in self.snap.all("items") if r.body["kind"] in MAJOR_KINDS]
            selections = self.snap.all("overview_selections")
            if len(selections) == 1:
                selected = set(selections[0].body["item_ids"])
                items = [r for r in items if r.id in selected]
            return OrderedDict((r.id, r) for r in sorted(items, key=lambda r: r.id)), OrderedDict()
        scoped = self.scoped_majors()
        nodes = OrderedDict(scoped)
        for use in self.snap.all("uses"):
            source, target = self.snap.major_of(use.body["from"]), self.snap.major_of(use.body["to"])
            if source is None or target is None:
                continue
            if source.id in scoped and target.id not in nodes:
                nodes[target.id] = target
            if target.id in scoped and source.id not in nodes:
                nodes[source.id] = source
        return OrderedDict(sorted(nodes.items())), scoped

    def boundary_uses(self, nodes: dict, scoped: dict) -> dict:
        pairs = defaultdict(list)
        selections = self.snap.all("overview_selections") if self.overview else []
        selected = set(selections[0].body["use_ids"]) if len(selections) == 1 else None
        for use in sorted(self.snap.all("uses"), key=lambda r: r.id):
            if selected is not None and use.id not in selected:
                continue
            source, target = self.snap.major_of(use.body["from"]), self.snap.major_of(use.body["to"])
            if source is None or target is None:
                self.problems.append(f"use {use.id} has an endpoint without a major owner")
                continue
            if source.id == target.id or source.id not in nodes or target.id not in nodes:
                continue
            if not self.overview and source.id not in scoped and target.id not in scoped:
                continue
            pairs[(source.id, target.id)].append(use)
        return OrderedDict(sorted(pairs.items()))

    def hypothesis_connections(self, nodes: dict, proof_pairs: dict) -> list:
        """Display only named conditions of an audited exact major target.

        The exact target scope, including its recorded ancestry, is authoritative.
        Proof-local, part-only, historical and proposed contexts never enlarge it.
        """
        if self.overview:
            return []
        pairs = OrderedDict()
        for ref in sorted(self.A["statements"], key=key_of):
            target = self.snap.get(ref)
            if target is None or target.collection != "items" or target.id not in nodes \
                    or target.body["kind"] not in MAJOR_KINDS:
                continue
            spec = self.snap.target_spec(ref)
            if spec is None or spec.body["state"] != "registered":
                continue
            statement = self.pinned_record(spec.body["statement_ref"]) if spec.body["statement_ref"] else spec
            if statement is None or statement.body is None:
                # The detail builder reports the missing exact statement. Do not
                # silently replace that historical form with a current synopsis.
                continue
            for scope in self.scope_chain(self.snap.exact_scope(ref)):
                for premise_ref in scope.body["assumptions"]:
                    premise = self.snap.get(premise_ref)
                    if premise is None or premise.collection != "items" \
                            or premise.body["kind"] not in ("assumption", "definition") \
                            or premise.id == target.id:
                        continue
                    pair = (premise.id, target.id)
                    if pair not in pairs:
                        pairs[pair] = {"id": "hyp_" + connection_id(*pair)[5:],
                            "from": premise.id, "to": target.id,
                            "kind": "hypothesis" if premise.body["kind"] == "assumption" else "setup",
                            "premise_ref": pinned_of(premise), "target_ref": pinned_of(target),
                            "spec_ref": pinned_of(spec), "statement_ref": pinned_of(statement),
                            "scope_refs": [], "detail_key": f"item:{target.id}",
                            "proof_connection_id": connection_id(*pair) if pair in proof_pairs else None}
                    pin = pinned_of(scope)
                    if pin not in pairs[pair]["scope_refs"]:
                        pairs[pair]["scope_refs"].append(pin)
        return [pairs[pair] for pair in sorted(pairs)]

    # -- boundary traces (handoff 7.2) -----------------------------------------
    def trace(self, use: Record, owner: Record) -> dict:
        """Represented targets and context reached from one boundary use toward the owning result."""
        refinements = self.refinements_by_use.get(use.id, ())
        if refinements:
            combined = {key: OrderedDict() for key in ("uses", "groups", "arguments", "conclusions", "context")}
            combined["uses"][use.id] = use
            for refinement in refinements:
                combined["context"][key_of(ref_of(refinement))] = refinement
                for use_id in refinement.body["use_ids"]:
                    application = self.snap.live("uses", use_id)
                    if application is None:
                        continue
                    trace = self._trace_application(application, owner)
                    for kind, records in trace.items():
                        for record in records:
                            combined[kind][key_of(ref_of(record))] = record
            result = {kind: list(records.values()) for kind, records in combined.items()}
            result["conclusions"] = [self.snap.get(g.body["conclusion"]) for g in result["groups"]]
            return result
        return self._trace_application(use, owner)

    def _trace_application(self, use: Record, owner: Record) -> dict:
        snap = self.snap
        represented_uses, represented_groups, represented_arguments, conclusions = [use], [], [], []
        context: dict = OrderedDict()

        def add_context(record):
            if record is not None:
                context.setdefault((record.collection, record.id), record)

        add_context(snap.get(use.body["from"]))
        for anchor in self.anchors_of([use]):
            add_context(anchor)
        application = snap.application(use)
        if application.get("group_id") is None:
            return {"uses": represented_uses, "groups": represented_groups, "arguments": represented_arguments, "conclusions": conclusions,
                    "context": list(context.values())}
        visited_groups, visited_uses = set(), {use.id}
        frontier = [application["group_id"]]
        while frontier:
            group_id = frontier.pop(0)
            if group_id in visited_groups:
                continue
            visited_groups.add(group_id)
            group = snap.live("groups", group_id)
            if group is None:
                continue
            argument = snap.live("arguments", group.body["argument_id"])
            conclusion = snap.get(group.body["conclusion"])
            hidden = conclusion is not None and conclusion.collection == "items" \
                and conclusion.body["kind"] in INTERMEDIATE_KINDS
            if not hidden:
                # Only a major conclusion (including a statement part) ends the connection.
                # A hidden claim can have its own complete argument: its final group is still
                # an intermediate derivation represented by this connection, not the owner's
                # final composition.
                add_context(argument)
                add_context(group)
                for other in snap.member_records("uses_in_group", ref_of(group)):
                    if other.id not in visited_uses:
                        add_context(other)
                        add_context(snap.get(other.body["from"]))
                continue
            represented_groups.append(group)
            conclusions.append(conclusion)
            if argument is not None and argument.body["final_group_id"] == group.id \
                    and self.argument_section(argument) == "derivations":
                represented_arguments.append(argument)
            for anchor in self.anchors_of([group]):
                add_context(anchor)
            for other in snap.member_records("uses_in_group", ref_of(group)):
                if other.id in visited_uses:
                    continue
                # joint inputs entering the same hidden derivation are premises shown as context
                add_context(other)
                add_context(snap.get(other.body["from"]))
            for downstream in self.outgoing.get(key_of(ref_of(conclusion)), []):
                if downstream.id in visited_uses:
                    continue
                downstream_owner = snap.major_of(downstream.body["to"])
                if downstream_owner is None or downstream_owner.id != owner.id:
                    continue  # crossing into a different major result: that is another connection
                visited_uses.add(downstream.id)
                represented_uses.append(downstream)
                downstream_group = snap.application(downstream).get("group_id")
                if downstream_group is not None:
                    frontier.append(downstream_group)
        return {"uses": represented_uses, "groups": represented_groups, "arguments": represented_arguments, "conclusions": conclusions,
                "context": list(context.values())}

    # -- details -----------------------------------------------------------------
    def argument_section(self, argument: Record | None) -> str:
        target = self.snap.get(argument.body["target"]) if argument is not None else None
        return "derivations" if target is not None and target.collection == "items" \
            and target.body["kind"] in INTERMEDIATE_KINDS else "composition"

    def section_for_obligation(self, obligation: dict) -> str:
        role, kind = obligation["role"], obligation["kind"]
        if role in ("independent", "coordinator"):
            return "review"
        if kind == "source_fidelity":
            return "sources"
        if kind == "application":
            return "applications"
        if kind == "composition":
            return self.argument_section(self.snap.live("arguments", obligation["target"]["id"]))
        if kind == "external_source":
            return "statement"
        if kind in ("derivation", "case_coverage", "scope_discharge"):
            group = self.snap.live("groups", obligation["target"]["id"])
            if group is not None:
                argument = self.snap.live("arguments", group.body["argument_id"])
                if argument is not None and argument.body["final_group_id"] == group.id:
                    return self.argument_section(argument)
            return "derivations"
        return "review"

    def section_for_check(self, check: Record) -> str:
        if check.body["role"] != "primary":
            return "review"
        pseudo = {"role": "primary", "kind": check.body["kind"], "target": check.body["target"]}
        return self.section_for_obligation(pseudo)

    def place_obligations(self, detail: _Detail, ref):
        for oid in self.obligations_for(ref):
            detail.add(self.section_for_obligation(self.obligation_index[oid]), (), [oid])

    def place_checks(self, detail: _Detail, ref, *, independent_checks: list):
        for check in self.checks_for(ref):
            detail.add(self.section_for_check(check), [check])
            if check.body["role"] == "independent":
                independent_checks.append(check)

    def add_review_material(self, detail: _Detail, keys: set, independent_checks: list):
        snap = self.snap
        for rec in self.d.reconciliations:
            if key_of(rec.body["target"]) in keys:
                detail.add("review", [rec])
        for check in independent_checks:
            response = self.d.responses.get(check.body["response_id"]) if check.body["response_id"] else None
            detail.add("review", [response])
        seen_reviews = set()
        for record in list(detail.sections.get("applications", {}).get("record_refs", [])) \
                + list(detail.sections.get("derivations", {}).get("record_refs", [])) \
                + list(detail.sections.get("composition", {}).get("record_refs", [])) \
                + list(detail.sections.get("statement", {}).get("record_refs", [])) \
                + list(detail.sections.get("review", {}).get("record_refs", [])):
            if record["collection"] != "checks":
                continue
            for decision in self.reuse_by_check.get(record["id"], []):
                detail.add("review", [decision])
                review_id = decision.body["source_review_id"]
                if review_id not in seen_reviews:
                    seen_reviews.add(review_id)
                    detail.add("review", [snap.live("source_reviews", review_id)])

    def add_source_material(self, detail: _Detail, anchors: list, statements: list):
        snap = self.snap
        sources = OrderedDict()
        for anchor in anchors:
            detail.add("sources", [anchor])
            source = snap.live("sources", anchor.body["source_id"])
            if source is not None:
                sources.setdefault(source.id, source)
        for source in sources.values():
            detail.add("sources", [source])
        for statement in statements:
            for observation in sorted(self.d.observations_by_target.get(key_of(ref_of(statement)), []),
                                      key=lambda r: r.id):
                detail.add("sources", [observation])
        issues = OrderedDict()
        for anchor in anchors:
            for issue in self.issues_by_anchor.get(anchor.id, []):
                issues.setdefault(issue.id, issue)
        for source_id in sources:
            for issue in self.issues_by_source.get(source_id, []):
                issues.setdefault(issue.id, issue)
        open_count = sum(1 for issue in issues.values() if issue.body["lifecycle"] == "open")
        if issues:
            note = f"{open_count} open source issue(s) limit this material." if open_count else None
            detail.add("limitations", list(issues.values()), note=note)

    def add_findings(self, detail: _Detail, keys: set, use_ids: list):
        for finding in self.findings_for(keys, use_ids):
            detail.add("findings", [finding])
            for ref in finding.body["check_refs"]:
                self.register_pinned(ref)
            detail.add("findings", self.repairs_by_finding.get(finding.id, []))

    def item_detail(self, item: Record, in_scope: bool) -> _Detail:
        snap = self.snap
        detail = _Detail(self, f"item:{item.id}")
        parts = snap.member_records("parts_of_item", ref_of(item))
        statements = [item] + parts
        intermediates = snap.intermediates_of(item.id)
        note = None
        if not self.overview and not in_scope:
            note = "Outside the audit scope; shown as a neighbor of an audited result."
        detail.add("statement", statements, note=note)
        for statement in statements:
            self.add_exact_target(detail, statement)
        for statement in intermediates:
            self.add_exact_target(detail, statement, section="derivations")
        keys = {key_of(ref_of(r)) for r in statements + intermediates}
        use_ids: list = []
        independent_checks: list = []
        route_records: list = []
        for statement in statements:
            self.place_obligations(detail, ref_of(statement))
            self.place_checks(detail, ref_of(statement), independent_checks=independent_checks)
            for scope in self.scope_chain(snap.exact_scope(ref_of(statement))):
                detail.add("premises", [scope])
        arguments = OrderedDict()
        for member in statements + intermediates:
            for argument in snap.member_records("arguments_for_target", ref_of(member)):
                arguments.setdefault(argument.id, argument)
        for argument in arguments.values():
            keys.add(key_of(ref_of(argument)))
            route_records.append(argument)
            detail.add(self.argument_section(argument), [argument])
            self.place_obligations(detail, ref_of(argument))
            self.place_checks(detail, ref_of(argument), independent_checks=independent_checks)
            for scope in self.scope_chain(argument.body["scope_id"]):
                detail.add("premises", [scope])
            for scope in snap.member_records("scopes_in_argument", ref_of(argument)):
                detail.add("premises", [scope])
            final_id = argument.body["final_group_id"]
            for group in snap.member_records("groups_in_argument", ref_of(argument)):
                keys.add(key_of(ref_of(group)))
                route_records.append(group)
                section = self.argument_section(argument) if group.id == final_id else "derivations"
                detail.add(section, [group])
                self.place_obligations(detail, ref_of(group))
                self.place_checks(detail, ref_of(group), independent_checks=independent_checks)
                for scope_id in [group.body["scope_id"]] + list(group.body["case_scope_ids"]):
                    for scope in self.scope_chain(scope_id):
                        detail.add("premises", [scope])
                conclusion = snap.get(group.body["conclusion"])
                if conclusion is not None and conclusion.collection == "items" \
                        and conclusion.body["kind"] in INTERMEDIATE_KINDS:
                    detail.add("derivations", [conclusion])
            for coverage in snap.member_records("coverage_in_argument", ref_of(argument)):
                route_records.append(coverage)
                detail.add("coverage", [coverage])
            for boundary in snap.proof_boundaries(argument.id):
                detail.add("coverage", [boundary])
                review_pin = boundary.body["source_review_ref"]
                review = self.pinned_record(review_pin)
                detail.add("coverage", [review])
        member_uses = OrderedDict()
        for member in statements + intermediates:
            for use in snap.member_records("incoming_uses", ref_of(member)):
                member_uses.setdefault(use.id, use)
        # Groups with no argument behind them (migrated overview groups stay provenance
        # annotations) never appear through groups_in_argument; collect them by conclusion
        # with their member uses so a cases group keeps its case qualification visible.
        provenance = OrderedDict()
        for member in statements + intermediates:
            for group in snap.groups_for_conclusion(ref_of(member)):
                if group is not None and group.body["argument_id"] is None:
                    provenance.setdefault(group.id, group)
        for group in provenance.values():
            keys.add(key_of(ref_of(group)))
            route_records.append(group)
            detail.add("derivations", [group])
            self.place_obligations(detail, ref_of(group))
            self.place_checks(detail, ref_of(group), independent_checks=independent_checks)
            for scope_id in [group.body["scope_id"]] + list(group.body["case_scope_ids"]):
                for scope in self.scope_chain(scope_id):
                    detail.add("premises", [scope])
            for use in snap.member_records("uses_in_group", ref_of(group)):
                member_uses.setdefault(use.id, use)
        for use in member_uses.values():
            keys.add(key_of(ref_of(use)))
            use_ids.append(use.id)
            route_records.append(use)
            detail.add("applications", [use])
            self.add_application_detail(detail, use)
            self.place_obligations(detail, ref_of(use))
            self.place_checks(detail, ref_of(use), independent_checks=independent_checks)
            supplier_owner = snap.major_of(use.body["from"])
            if supplier_owner is not None and supplier_owner.id != item.id:
                detail.add("premises", [snap.get(use.body["from"])])
        detail.add("derivations", intermediates)
        self.add_findings(detail, keys, use_ids)
        detail.reader = self.item_reader(detail, item, statements, intermediates, arguments, member_uses, provenance)
        self.add_source_material(detail, self.anchors_of(statements + intermediates + route_records), statements)
        self.add_review_material(detail, keys, independent_checks)
        detail.reader["finding_refs"] = [ref for ref in detail.sections.get("findings", {}).get("record_refs", [])
            if ref["collection"] == "findings" and self.pinned_record(ref).body["lifecycle"] == "open"]
        detail.reader["source_limit_refs"] = [ref for section in ("limitations", "sources")
            for ref in detail.sections.get(section, {}).get("record_refs", [])
            if (ref["collection"] == "source_issues" and self.pinned_record(ref).body["lifecycle"] == "open")
            or (ref["collection"] == "sources" and self.pinned_record(ref).body.get("limitation"))]
        return detail

    def reader_scope(self, detail, scope_id):
        """Keep context ancestry and named premises together, without flattening local scopes."""
        cache_key = (detail.key, scope_id)
        if cache_key in self._reader_scopes:
            return self._reader_scopes[cache_key]
        result = []
        for scope in self.scope_chain(scope_id):
            assumptions = [self.snap.get(ref) for ref in scope.body["assumptions"]]
            assumptions = [record for record in assumptions if record is not None]
            detail.add("premises", [scope] + assumptions)
            self.add_source_material(detail, self.anchors_of([scope] + assumptions), assumptions)
            result.append({"scope_ref": pinned_of(scope),
                           "assumption_refs": [pinned_of(record) for record in assumptions]})
        self._reader_scopes[cache_key] = result
        return result

    def reader_support_explanation(self, detail, key, assessment):
        """Pin the existing support trace for display, without deriving another verdict."""
        if self.overview or self.A["mode"] == "triage" \
                or assessment.get("availability") not in ("conditional", "unavailable"):
            return None
        if key[0] == "statement" and self.snap.kind_of({"collection": key[1], "id": key[2]}) \
                in ("assumption", "definition"):
            return None
        explanation = self.d.support_closure.explain(key, with_local_examinations=True)
        if explanation is None:
            return None

        def pin(ref):
            record = self.snap.get(ref) if ref else None
            if record is None:
                return None
            section = {"uses": "applications", "arguments": "derivations",
                       "groups": "derivations"}.get(record.collection, "premises")
            detail.add(section, [record])
            return pinned_of(record)

        result = {field: explanation[field] for field in ("availability", "code", "message")}
        result["target_ref"] = pin(explanation.get("target"))
        result["path_refs"] = [p for ref in explanation.get("path", []) if (p := pin(ref))]
        if result["code"] == "local_examination_unresolved":
            result["message"] = self.reader_local_support_message(
                explanation["target"], explanation["local_examinations"], result["availability"])
        for field in ("source_scope", "active_scope", "blocking_scope", "group_scope"):
            if field + "_id" in explanation:
                identity = explanation[field + "_id"]
                result[field + "_ref"] = pin({"collection": "scopes", "id": identity}) if identity else None
        return result

    def reader_local_support_message(self, target, examinations, availability):
        fallback = f"Support for this requirement remains {availability}."
        unresolved = [(kind, support) for kind, support in examinations.items() if support != "supported"]
        if len(unresolved) != 1:
            return fallback
        kind, support = unresolved[0]
        record = self.snap.get(target)
        obligation = self.d.obligation_for(target, kind)
        constituent = self.d.constituents.get(obligation["id"]) if obligation else None
        if record is None or constituent is None:
            return fallback
        adopted = self.d._effective_constituent(constituent)
        if adopted["state"] != "complete" or adopted["freshness"] != "current" or adopted["disputed"]:
            return fallback
        outcome = adopted["outcome"]
        result = {
            ("unavailable", "defect", "gap"): "records a gap",
            ("unavailable", "defect", "refuted"): "records a refutation",
            ("conditional", "open", "inconclusive"): "remains inconclusive",
        }.get((availability, support, outcome))
        if result is None:
            return fallback
        for ref in adopted["check_refs"]:
            check = self.snap.get(ref)
            if check is None or check.collection != "checks" or check.body["target"] != target \
                    or check.body["kind"] != kind or check.body["outcome"] != outcome:
                continue
            info = self.d.judgment_info(check)
            if info["state"] == "complete" and info["freshness"] == "current" and not info["superseded"]:
                subject = {"composition": "proof" if record.body.get("origin") == "source" else "argument",
                           "derivation": "proof step", "application": "application",
                           "case_coverage": "case analysis", "scope_discharge": "discharge of assumptions",
                           "external_source": "external source requirement"}[kind]
                return f"The examination of this {subject} {result}."
        return fallback

    def item_reader(self, detail, item, statements, intermediates, arguments, member_uses, provenance):
        """Select reader contexts from this snapshot; all prose remains in pinned record bodies."""
        snap = self.snap
        targets = []
        for statement in statements:
            ref = ref_of(statement)
            spec = snap.target_spec(ref)
            source = statement
            exact_state = spec.body["state"] if spec else "missing"
            if spec is not None and spec.body["state"] == "registered":
                source = self.pinned_record(spec.body["statement_ref"]) if spec.body["statement_ref"] else spec
                if source is None or source.body is None:
                    # Never label a current synopsis as the historical statement examined.
                    self.problems.append(f"exact statement for {key_of(ref)} has no stored body")
                    source, exact_state = statement, "missing"
            assessment = self.A["assessments"].get(key_of(ref))
            public = public_assessment(assessment) if assessment else \
                public_assessment(reduce([])) if self.overview else \
                dict(OUTSIDE_SCOPE, check_refs=[], finding_refs=[], missing_obligation_ids=[])
            targets.append({"target_ref": pinned_of(statement), "spec_ref": pinned_of(spec) if spec else None,
                "statement_ref": pinned_of(source), "statement_field": "statement",
                "exact_state": exact_state,
                "scope_chain": self.reader_scope(detail, snap.exact_scope(ref)),
                "assessment": public,
                "support_explanation": self.reader_support_explanation(detail,
                    self.d.support_closure.statement_key(ref, snap.exact_scope(ref)), public)})

        # Follow only recorded application inferences. Ownership supplies the search boundary,
        # never evidence that an owned subsidiary claim is required by the displayed result.
        target_records = {key_of(ref_of(record)): record for record in statements}
        intermediate_keys = {key_of(ref_of(record)) for record in intermediates}
        reaches = {key: {key} for key in target_records}
        predecessors = defaultdict(set)
        for use in member_uses.values():
            application = snap.application(use)
            group = snap.live("groups", application.get("group_id"))
            supplier = key_of(use.body["from"])
            if group is not None and group.body["conclusion"] == use.body["to"] \
                    and supplier in intermediate_keys:
                predecessors[key_of(group.body["conclusion"])].add(supplier)
        frontier = deque(target_records)
        while frontier:
            conclusion = frontier.popleft()
            for supplier in sorted(predecessors.get(conclusion, ())):
                reached = reaches.setdefault(supplier, set())
                new = reaches[conclusion] - reached
                if new:
                    reached.update(new)
                    frontier.append(supplier)

        def context(ref, associated=True):
            key = key_of(ref)
            relation = "unassociated" if not associated else "target" if key in target_records else \
                "linked_intermediate" if reaches.get(key) else "subsidiary"
            return {"relation": relation, "reaches_target_refs":
                    [pinned_of(target_records[key]) for key in sorted(reaches.get(key, ()))]}

        def group_context(group):
            for identity in group.body["discharges"]:
                self.reader_scope(detail, identity)
            return {"group_ref": pinned_of(group),
                "scope_chain": self.reader_scope(detail, group.body["scope_id"]),
                "case_scopes": [{"scope_ref": pinned_of(snap.live("scopes", identity)),
                                 "scope_chain": self.reader_scope(detail, identity)}
                                for identity in group.body["case_scope_ids"]],
                "discharged_scope_refs": [pinned_of(snap.live("scopes", identity))
                                          for identity in group.body["discharges"]]}

        argument_rows = []
        for argument in arguments.values():
            groups = [group_context(group) for group in snap.member_records("groups_in_argument", ref_of(argument))]
            argument_rows.append({"argument_ref": pinned_of(argument),
                "target_ref": pinned_of(snap.get(argument.body["target"])),
                **context(argument.body["target"]),
                "scope_chain": self.reader_scope(detail, argument.body["scope_id"]), "groups": groups})

        summary_for = defaultdict(list)
        for summary in member_uses.values():
            for refinement in self.refinements_by_use.get(summary.id, ()):
                for identity in refinement.body["use_ids"]:
                    summary_for[identity].append(pinned_of(summary))
        application_rows = []
        for use in member_uses.values():
            extension = snap.live("application_details", use.id)
            application = snap.application(use)
            application_record = extension or (use if use.body.get("group_id") or use.body.get("needed_form") else None)
            group = snap.live("groups", application.get("group_id"))
            # Draft applications may retain an unfinished group assignment. It cannot
            # supply an inference route or inherited setup for a different recipient.
            associated = group is not None and group.body["conclusion"] == use.body["to"]
            argument = snap.live("arguments", group.body["argument_id"]) if associated else None
            if group is not None and not associated:
                detail.add("derivations", [group])
            supplier, recipient = snap.get(use.body["from"]), snap.get(use.body["to"])
            detail.add("premises", [supplier])
            self.add_source_material(detail, self.anchors_of([supplier]), [supplier])
            scope_id = application.get("scope_id") or (group.body["scope_id"] if associated else None)
            assessment = public_assessment(self.finalized_use_assessment(use))
            if extension is None and not application.get("needed_form"):
                assessment = public_assessment(reduce([]))
                assessment.update(label="recorded connection", explanation=
                    "this recorded summary has no completed exact application assessment")
            if self.A["mode"] == "triage":
                assessment = _triage_assessment(assessment)
            refinements = self.refinements_by_use.get(use.id, ())
            refined_refs = OrderedDict()
            for refinement in refinements:
                for identity in refinement.body["use_ids"]:
                    refined = snap.live("uses", identity)
                    if refined is not None:
                        detail.add("applications", [refined])
                        refined_refs.setdefault(identity, pinned_of(refined))
            application_rows.append({"use_ref": pinned_of(use),
                "application_ref": pinned_of(application_record) if application_record else None,
                "from_ref": pinned_of(supplier), "to_ref": pinned_of(recipient),
                "argument_ref": pinned_of(argument) if argument else None,
                "group_ref": pinned_of(group) if group else None,
                "scope_chain": self.reader_scope(detail, scope_id),
                **context(use.body["to"], associated),
                "assessment": assessment,
                "support_explanation": self.reader_support_explanation(detail, ("use", use.id), assessment),
                "refinement_refs": [pinned_of(record) for record in refinements],
                "refined_use_refs": list(refined_refs.values()), "summary_use_refs": summary_for[use.id]})
        return {"version": 1, "item_ref": pinned_of(item), "strategy_ref": pinned_of(item),
                "targets": targets, "arguments": argument_rows, "applications": application_rows,
                "provenance_groups": [group_context(group) for group in provenance.values()],
                "finding_refs": [], "source_limit_refs": []}

    def add_exact_target(self, detail, statement, *, section="statement"):
        spec = self.snap.target_spec(ref_of(statement))
        if spec is None:
            return
        detail.add(section, [spec], note="Exact audited targets identify the mathematical form and scope examined.")
        self.place_obligations(detail, ref_of(spec))
        for scope in self.scope_chain(spec.body["scope_id"]):
            detail.add("premises", [scope])
        detail.add(section, self.d.observations_by_target.get(key_of(ref_of(spec)), ()))
        if spec.body.get("fidelity_ref"):
            pin = spec.body["fidelity_ref"]
            detail.add(section, [self.pinned_record(pin)])
        if spec.body.get("statement_ref"):
            pin = spec.body["statement_ref"]
            detail.add(section, [self.pinned_record(pin)])

    def add_application_detail(self, detail, use):
        application = self.snap.live("application_details", use.id)
        if application is not None:
            detail.add("applications", [application])
            group = self.snap.live("groups", application.body["group_id"])
            scope_id = application.body.get("scope_id") or (group.body["scope_id"] if group else None)
            for scope in self.scope_chain(scope_id):
                detail.add("premises", [scope])
        for refinement in self.refinements_by_use.get(use.id, ()):
            detail.add("applications", [refinement], note="Summary connections retain their source meaning. "
                       "Refinements link to exact applications; the summary is not an extra checked implication.")

    def connection_detail(self, cid: str, traces: list, context: list) -> _Detail:
        detail = _Detail(self, f"conn:{cid}")
        keys, use_ids, independent_checks = set(), [], []
        boundary = [t["uses"][0] for t in traces]
        for use in boundary:
            keys.add(key_of(ref_of(use)))
            use_ids.append(use.id)
            detail.add("applications", [use])
            self.add_application_detail(detail, use)
            self.place_obligations(detail, ref_of(use))
            self.place_checks(detail, ref_of(use), independent_checks=independent_checks)
            detail.add("premises", [self.snap.get(use.body["from"])])
        for trace in traces:
            for argument in trace["arguments"]:
                keys.add(key_of(ref_of(argument)))
                detail.add("derivations", [argument])
                self.place_obligations(detail, ref_of(argument))
                self.place_checks(detail, ref_of(argument), independent_checks=independent_checks)
            for use in trace["uses"][1:]:
                keys.add(key_of(ref_of(use)))
                use_ids.append(use.id)
                detail.add("derivations", [use])
                self.add_application_detail(detail, use)
                self.place_obligations(detail, ref_of(use))
                self.place_checks(detail, ref_of(use), independent_checks=independent_checks)
            for group, conclusion in zip(trace["groups"], trace["conclusions"]):
                keys.add(key_of(ref_of(group)))
                detail.add("derivations", [group, conclusion])
                self.place_obligations(detail, ref_of(group))
                self.place_checks(detail, ref_of(group), independent_checks=independent_checks)
        composition_note = ("Final composition of the owning result; assessed on the result, "
                            "not on this connection.")
        for record in context:
            if record.collection in ("arguments", "groups"):
                detail.add("composition", [record], self.obligations_for(ref_of(record), roles=("primary",)),
                           note=composition_note)
            elif record.collection == "uses":
                detail.add("premises", [record])
            elif record.collection in ("items", "parts"):
                detail.add("premises", [record])
                self.add_exact_target(detail, record)
            elif record.collection == "connection_refinements":
                detail.add("applications", [record], note="A refinement maps the source-backed summary to the exact applications listed here.")
        self.add_findings(detail, keys, use_ids)
        anchors = []
        for trace in traces:
            anchors.extend(self.anchors_of(trace["uses"] + trace["groups"] + trace["arguments"]))
        unique = OrderedDict((a.id, a) for a in sorted(anchors, key=lambda r: r.id))
        self.add_source_material(detail, list(unique.values()), [])
        self.add_review_material(detail, keys, independent_checks)
        return detail

    # -- assembly ------------------------------------------------------------------
    def node_assessment(self, item: Record, scoped: dict) -> dict:
        key = key_of(ref_of(item))
        if key in self.A["assessments"]:
            return public_assessment(self.A["assessments"][key])
        if self.overview:
            return public_assessment(reduce([]))
        parts = [p for p in self.snap.member_records("parts_of_item", ref_of(item))
                 if key_of(ref_of(p)) in self.A["assessments"]]
        if parts:
            constituents, indicator = [], "not_required"
            for part in parts:
                constituents.extend(self.d.statement_constituents(part))
                candidate = self.A["independent"].get(key_of(ref_of(part)), "not_required")
                if INDICATOR_RANK[candidate] > INDICATOR_RANK[indicator]:
                    indicator = candidate
            result = reduce(_dedupe_constituents(constituents), independent=indicator)
            return public_assessment(self.d.review_display.attach(result, targets=[ref_of(item)], owners=[item.id]))
        return self.d.review_display.attach(dict(OUTSIDE_SCOPE, check_refs=[], finding_refs=[], missing_obligation_ids=[]),
                                            finding_ids=[])

    def build(self) -> tuple:
        snap, A = self.snap, self.A
        nodes, scoped = self.node_set()
        pairs = self.boundary_uses(nodes, scoped)
        hypotheses = self.hypothesis_connections(nodes, pairs)
        # Add only required endpoints. Computing proof pairs first preserves the
        # existing audit boundary and prevents context nodes from expanding it.
        for relation in hypotheses:
            nodes.setdefault(relation["from"], snap.get(relation["premise_ref"]))
        nodes = OrderedDict(sorted(nodes.items()))
        connections, connection_details = [], OrderedDict()
        edges = []
        for (source_id, target_id), uses in pairs.items():
            owner = nodes[target_id]
            cid = connection_id(source_id, target_id)
            traces = [self.trace(use, owner) for use in uses]
            partition: dict = OrderedDict()
            for use, trace in zip(uses, traces):
                application = snap.application(use)
                group = snap.live("groups", application.get("group_id"))
                argument_id = None if group is None else group.body["argument_id"]
                partition.setdefault((argument_id, application.get("group_id")), []).append((use, trace))
            groups_out, all_constituents, connection_targets, context = [], [], [], OrderedDict()
            for (argument_id, group_id), members in sorted(partition.items(), key=lambda kv: (kv[0][0] or "", kv[0][1] or "")):
                constituents = []
                display_targets = [{"collection": "groups", "id": group_id}] if group_id else []
                for use, trace in members:
                    display_targets.extend(ref_of(record) for kind in ("uses", "groups", "arguments")
                                           for record in trace[kind])
                    for rep in trace["uses"]:
                        constituents.extend(self.constituents_for_use(rep))
                    for group in trace["groups"]:
                        constituents.extend(self.constituents_for_group(group))
                    for argument in trace["arguments"]:
                        constituents.extend(dict(self.d.constituent_for(oid)) for oid in
                                            self.d.by_target.get(key_of(ref_of(argument)), []))
                    for record in trace["context"]:
                        context.setdefault((record.collection, record.id), record)
                constituents = _dedupe_constituents(constituents)
                display_targets.extend(c["target"] for c in constituents if c.get("target"))
                connection_targets.extend(display_targets)
                obligation_ids = sorted({c["obligation_id"] for c in constituents if c.get("obligation_id")})
                group_assessment = self.examined_aggregate(reduce(constituents), constituents,
                    [use for use, _ in members])
                if A["mode"] == "triage":
                    group_assessment = _triage_assessment(group_assessment)
                groups_out.append({"argument_id": argument_id, "group_id": group_id,
                                   "inference_kind": snap.live("groups", group_id).body["kind"] if group_id else None,
                                   "use_ids": sorted(use.id for use, _ in members),
                                   "obligation_ids": obligation_ids,
                                   "assessment": public_assessment(self.d.review_display.attach(group_assessment,
                                       targets=display_targets,
                                       use_ids=[use.id for use, _ in members]))})
                all_constituents.extend(constituents)
            all_constituents = _dedupe_constituents(all_constituents)
            obligation_ids = sorted({c["obligation_id"] for c in all_constituents if c.get("obligation_id")})
            support_refs, seen = [], set()
            for c in all_constituents:
                for ref in c.get("check_refs", ()):
                    key = (ref["collection"], ref["id"])
                    if key not in seen:
                        seen.add(key)
                        support_refs.append(_unpinned(ref))
                    self.register_pinned(ref)
            context_refs = [ref_of(r) for r in context.values()]
            represented = {u.id: u for trace in traces for u in trace["uses"]
                           if snap.live("application_details", u.id) is not None}
            application_assessments = []
            for use_id, use in sorted(represented.items()):
                application = snap.application(use)
                group = snap.live("groups", application.get("group_id"))
                application_assessments.append({"use_id": use_id, "group_id": application.get("group_id"),
                    "scope_id": application.get("scope_id") or (group.body["scope_id"] if group else None),
                    "argument_id": group.body["argument_id"] if group else None,
                    "assessment": public_assessment(self.finalized_use_assessment(use))})
            connection_assessment = public_assessment(self.examined_aggregate(
                reduce(all_constituents), all_constituents, uses))
            summary_uses = [u.id for u in uses if snap.live("application_details", u.id) is None]
            if not all_constituents and summary_uses:
                connection_assessment.update({"label": "source contribution",
                    "explanation": "this source-backed summary has no completed exact application assessment"})
            if connection_assessment["state"] == "green" and any(r.body["state"] != "registered"
                    for use in uses for r in self.refinements_by_use.get(use.id, ())):
                connection_assessment.update({"state": "amber", "label": "draft refinement",
                    "explanation": "mapped applications have judgments, but the summary interpretation remains draft"})
            if A["mode"] == "triage":
                connection_assessment = _triage_assessment(connection_assessment)
                for application in application_assessments:
                    application["assessment"] = _triage_assessment(application["assessment"])
            self.d.review_display.attach(connection_assessment,
                targets=connection_targets,
                use_ids=[use.id for use in uses])
            connections.append({"id": cid, "from": source_id, "to": target_id,
                                "primary_use_ids": sorted(use.id for use in uses), "groups": groups_out,
                                "summary_use_ids": summary_uses, "applications": application_assessments,
                                "support_refs": support_refs, "obligation_ids": obligation_ids,
                                "context_refs": context_refs,
                                "assessment": connection_assessment,
                                "detail_key": f"conn:{cid}"})
            connection_details[cid] = (traces, list(context.values()))
            edges.append((source_id, target_id))
        edges.extend((relation["from"], relation["to"]) for relation in hypotheses
                     if relation["proof_connection_id"] is None)
        node_list = []
        details = OrderedDict()
        for item_id, item in nodes.items():
            node_list.append({"id": item_id, "item_ref": pinned_of(item), "kind": item.body["kind"],
                              "label": item.body["label"], "caption": item.body["caption"],
                              "assessment": self.node_assessment(item, scoped), "detail_key": f"item:{item_id}"})
            details[f"item:{item_id}"] = self.item_detail(item, item_id in scoped).build()
        for connection in connections:
            traces, context = connection_details[connection["id"]]
            detail = self.connection_detail(connection["id"], traces, context)
            for application in connection["applications"]:
                application["support_explanation"] = self.reader_support_explanation(
                    detail, ("use", application["use_id"]), application["assessment"])
            details[connection["detail_key"]] = detail.build()
        audit_keys = {key_of(ref_of(self.d.audit))} if self.d.audit is not None else set()
        audit_findings = self.findings_for(audit_keys)
        if self.d.audit is not None and (audit_findings or any(
                o["required"] and o["target"] == ref_of(self.d.audit) for o in A["obligations"])):
            # Global examinations need a real reader destination, but never a
            # scientific graph node. Optional protocol rows need no new panel.
            detail = _Detail(self, f"audit:{self.d.audit.id}")
            detail.add("review", [self.d.audit])
            self.place_obligations(detail, ref_of(self.d.audit))
            self.place_checks(detail, ref_of(self.d.audit), independent_checks=[])
            self.add_findings(detail, audit_keys, [])
            cited = list(audit_findings)
            for finding in audit_findings:
                cited.extend(self.repairs_by_finding.get(finding.id, []))
                checks = [self.pinned_record(ref) for ref in finding.body["check_refs"]]
                detail.add("review", checks)
                cited.extend(checks)
            self.add_source_material(detail, self.anchors_of([r for r in cited if r is not None]), [])
            details[detail.key] = detail.build()
        obligations = []
        for obligation in A["obligations"]:
            for ref in obligation["check_refs"]:
                self.register_pinned(ref)
            for ref in obligation["assessment"]["check_refs"]:
                self.register_pinned(ref)
            obligations.append({"id": obligation["id"], "target": _unpinned(obligation["target"]),
                                "kind": obligation["kind"], "role": obligation["role"],
                                "check_refs": [dict(r) for r in obligation["check_refs"]],
                                "assessment": public_assessment(obligation["assessment"])})
        for node in node_list:
            for ref in node["assessment"]["check_refs"]:
                self.register_pinned(ref)
        for group in A["findings"].values():
            if isinstance(group, list):
                for entry in group:
                    ref = entry["ref"] if "ref" in entry else entry
                    if "version" in ref:
                        self.register_pinned(ref)
        for ref in A["source_limits"]:
            self.register_pinned(ref)
        if not self.overview:
            self.register(self.d.audit)
        locations, located = [], set()
        for detail_key, detail in details.items():
            for section in detail["sections"]:
                for ref in section["record_refs"]:
                    key = _pin_key(ref)
                    if key not in located:
                        located.add(key)
                        locations.append({"ref": dict(ref), "detail_key": detail_key, "section_key": section["key"]})
        for key, record in self.records.items():
            if key in located:
                continue
            if record.collection in PROOF_RECORD_COLLECTIONS or record.collection == "findings":
                self.problems.append(f"{record.collection}:{record.id}:{record.version} has no reader location")
        layout = self.layout(list(nodes), edges)
        records = [{"ref": {"collection": c, "id": i, "version": v}, "body": self.records[(c, i, v)].body}
                   for (c, i, v) in sorted(self.records)]
        findings = A["findings"]
        summary = {
            "scope": {"mode": A["scope"]["mode"], "target_refs": [_unpinned(r) for r in A["scope"]["target_refs"]],
                      "exclusions": list(A["scope"]["exclusions"])},
            "progress": dict(A["progress"]),
            "findings": {"open": len(findings["open"]), "resolved": len(findings["resolved"]),
                         "superseded": len(findings["superseded"]),
                         "refs": _ids([entry["ref"] for entry in findings["refs"]])},
            "source_limits": _ids(A["source_limits"]),
            "limitations": list(A["problems"]),
            "published_revision": A["published_revision"],
            "factual": factual_summary(self.d, A),
        }
        # The imported overview's boundaries remain provenance even when an
        # audit selects a different set of targets. Do not merge the two scopes.
        papers = self.snap.all("papers")
        if len(papers) == 1 and any(key in papers[0].body for key in ("scope", "exclusions")):
            summary["overview_scope"] = {"text": papers[0].body.get("scope"),
                                         "exclusions": list(papers[0].body.get("exclusions", []))}
        projection = {
            "projection_version": PROJECTION_VERSION,
            "snapshot_revision": A["revision"],
            "audit_id": A["audit_id"],
            "nodes": node_list,
            "connections": connections,
            "records": records,
            "obligations": obligations,
            "details": dict(details),
            "record_locations": locations,
            "summary": summary,
            "layout": layout,
        }
        if not self.overview:
            projection["hypothesis_connections"] = hypotheses
            displays = self.d.review_display
            projection["finding_displays"] = {ident: displays.finding(ident) for ident in sorted(displays.findings)}
            counts = Counter(row["status"] for row in projection["finding_displays"].values())
            summary["findings"]["current_by_review_status"] = {
                status: counts[status] for status in ("severe", "moderate", "minor", "unresolved", "unrated")}
            logical = reduce([c for statement in self.d.statements
                              for c in self.d.statement_constituents(statement)])
            if A["mode"] == "triage":
                logical = _triage_assessment(logical)
            summary["review_display"] = displays.assessment(logical, finding_ids=list(displays.findings))
            detail_displays = {node["detail_key"]: node["assessment"]["review_display"] for node in node_list}
            detail_displays.update({conn["detail_key"]: conn["assessment"]["review_display"] for conn in connections})
            for detail_key, detail in details.items():
                if detail_key in detail_displays:
                    detail["review_display"] = detail_displays[detail_key]
                elif detail_key.startswith("audit:"):
                    detail["review_display"] = displays.assessment(
                        A["assessments"].get(key_of(ref_of(self.d.audit)), reduce([])),
                        targets=[ref_of(self.d.audit)], finding_ids=[])
                reader = detail.get("reader") or {}
                for target in reader.get("targets", []):
                    if "review_display" not in target["assessment"]:
                        displays.attach(target["assessment"], targets=[target["target_ref"]])
                for application in reader.get("applications", []):
                    if "assessment" in application:
                        use_ref = application["use_ref"]
                        displays.attach(application["assessment"],
                                        targets=[use_ref], use_ids=[use_ref["id"]])
        report = {"problems": list(A["problems"]) + self.problems,
                  "counts": {"nodes": len(node_list), "connections": len(connections), "records": len(records),
                             "obligations": len(obligations), "details": len(details), "locations": len(locations)}}
        return projection, report

    @staticmethod
    def layout(node_ids: list, edges: list) -> dict:
        if not node_ids:
            # There is nothing to place; the renderer's index mode draws no graph geometry.
            return {"mode": "index", "reasons": ["No statements are recorded yet, so no dependency graph is drawn."]}
        indegree = {n: 0 for n in node_ids}
        outgoing = defaultdict(list)
        for source, target in edges:
            indegree[target] += 1
            outgoing[source].append(target)
        queue = [n for n in node_ids if indegree[n] == 0]
        removed = set()
        while queue:
            node = queue.pop(0)
            removed.add(node)
            for target in outgoing[node]:
                indegree[target] -= 1
                if indegree[target] == 0:
                    queue.append(target)
        remaining = sorted(n for n in node_ids if n not in removed)
        if not remaining:
            return {"mode": "dag", "reasons": []}
        cycle = _find_cycle(remaining, outgoing)
        path = " to ".join(cycle) if cycle else ", ".join(remaining)
        return {"mode": "cyclic",
                "reasons": [f"Connections form a cycle under major-owner projection ({path}); return arrows "
                            "are routed above the connected results, preserving every direction.",
                            "Layout does not establish mathematical validity or circularity; "
                            "every recorded use is kept and its assessment is unchanged."]}


def _find_cycle(nodes: list, outgoing: dict) -> list:
    remaining = set(nodes)
    for start in nodes:
        stack = [(start, [start])]
        seen = set()
        while stack:
            node, path = stack.pop()
            for target in sorted(outgoing.get(node, [])):
                if target not in remaining:
                    continue
                if target == start:
                    return path + [start]
                if target not in seen:
                    seen.add(target)
                    stack.append((target, path + [target]))
    return []


def project(db: Database, *, revision: int | None = None, audit_id: str | None = None,
            derived=None) -> tuple:
    """Build the projection and a report ``{problems, counts}`` for one snapshot."""
    derivation, result = derived if derived is not None else derive_full(db, revision=revision, audit_id=audit_id)
    if derived is not None and ((revision is not None and result["revision"] != revision)
            or (audit_id is not None and result["audit_id"] != audit_id)):
        raise InvalidRequest("the supplied assessment describes another revision or audit")
    projection, report = _Projector(db, derivation, result).build()
    if derivation.audit is not None:
        from .work import build_work
        work = build_work(derivation, result)
        locations = {(entry["ref"]["collection"], entry["ref"]["id"]): entry
                     for entry in projection["record_locations"]}
        obligation_locations = defaultdict(list)
        for detail_key, detail in projection["details"].items():
            for section in detail["sections"]:
                for oid in section["obligation_ids"]:
                    obligation_locations[oid].append({"detail_key": detail_key,
                        "section_key": section["key"], "obligation_id": oid})
        for task in work["tasks"]:
            record = derivation.snap.get(task["target"])
            owner = derivation.snap.get(task["owner"]) if task["owner"] else record
            label = (owner.body.get("label") or owner.body.get("title") or owner.id) if owner else "Audit"
            kind_label = {"source_fidelity": "source comparison", "composition": "final composition"}.get(
                task["kind"], task["kind"].replace("_", " "))
            subject = None
            if record and record.collection == "groups":
                subject = derivation.snap.get(record.body["conclusion"])
            elif record and record.collection == "uses":
                subject = derivation.snap.get(record.body["from"])
            elif record and record.collection in ("items", "parts") and record != owner:
                subject = record
            if subject and subject.body.get("label") and subject != owner:
                kind_label += " (" + subject.body["label"] + ")"
            task["label"] = label + ": " + kind_label
            choices = obligation_locations.get(task["id"], [])
            preferred = "item:" + owner.id if owner and owner.collection == "items" else None
            chosen = next((choice for choice in choices if choice["detail_key"] == preferred),
                          choices[0] if choices else None)
            task["location"] = dict(chosen, ref=pinned_of(record)) if chosen and record else \
                locations.get((task["target"]["collection"], task["target"]["id"]))
        projection["worklist"] = {k: work[k] for k in ("revision", "analysis_complete", "tasks", "coordinator_actions",
                                                     "diagnostic_count", "diagnostics_truncated")}
    else:
        projection["worklist"] = None
    return projection, report


def build_projection(db: Database, *, revision: int | None = None, audit_id: str | None = None) -> dict:
    """The reader projection for one snapshot (implementation-handoff 7.1 to 7.3)."""
    return project(db, revision=revision, audit_id=audit_id)[0]


__all__ = ["PROOF_RECORD_COLLECTIONS", "SECTION_ORDER", "SECTION_TITLES", "build_projection", "connection_id",
           "factual_summary", "project", "public_assessment"]
