"""Uncommitted authoring assistance derived from the live validation contract.

These views supply shapes and candidate identities, never mathematical decisions.
Worker guidance is deliberately independent of the private assignment manifest.
"""
from __future__ import annotations

from copy import deepcopy

from . import CONTRACT_VERSION, PROTOCOL_VERSION
from . import contract as c
from .errors import ConflictError, InvalidRequest
from .ids import new_id, valid_id

FINDING_CARD_NOTE = (
    "Rate established issues from their already recorded consequence using evidence-and-verdicts.md; "
    "leave severity omitted when that consequence does not support a rubric rating, without further investigation. "
    "Inconclusive limitations have no inferred defect severity. "
    "Write description as one short issue sentence with one decisive formula or exact witness when useful. "
    "Write impact_reason as one short sentence stating what remains valid and what changes, "
    "including an already apparent correction when useful. "
    "Use explicit LaTeX delimiters and JSON-escaped backslashes as in mathematical-checking.md. "
    "Keep longer derivations and inspection-process details in the existing examination reasoning; "
    "no separate card-writing pass. "
    "Keep source locators in the existing evidence references.")


def describe(spec):
    """A compact, informational shape; the contract remains the only validator."""
    if isinstance(spec, c.Obj):
        result = {"fields": {name: describe(child) for name, child in spec.fields.items()}}
        if spec.optional:
            result["optional_fields"] = sorted(spec.optional)
    elif isinstance(spec, c.OneOf):
        result = {"one_of": [describe(option) for option in spec.options]}
    elif isinstance(spec, c.Arr):
        result = {"array_of": describe(spec.inner)}
        if spec.nonempty:
            result["nonempty"] = True
    elif isinstance(spec, c.RefT):
        result = {"type": "PinnedRef" if spec.pinned else "Ref",
                  "keys": ["collection", "id"] + (["version"] if spec.pinned else [])}
        if spec.collections != c.COLLECTIONS:
            result["collections"] = list(spec.collections)
    elif isinstance(spec, c.Enum):
        result = {"enum": list(spec.values)}
    elif isinstance(spec, c.Const):
        result = {"constant": spec.expected}
    elif isinstance(spec, c.Id):
        result = {"type": "identifier"}
        if spec.target:
            result["collection"] = spec.target
    elif isinstance(spec, c.Int):
        result = {"type": "integer"}
        if spec.minimum is not None:
            result["minimum"] = spec.minimum
    elif isinstance(spec, c.Str):
        result = {"type": "string"}
        if spec.nonempty:
            result["nonempty"] = True
    elif isinstance(spec, c.Hash):
        result = {"type": "lowercase_sha256"}
    elif isinstance(spec, c.Bool):
        result = {"type": "boolean"}
    elif isinstance(spec, c.RequestVersion):
        result = {"type": "request_contract_version", "current": CONTRACT_VERSION}
    elif isinstance(spec, c.Null):
        result = {"type": "null"}
    elif isinstance(spec, c.Any):
        result = {"type": "any"}
    else:
        raise TypeError(f"unsupported contract type {type(spec).__name__}")
    if spec.nullable and not isinstance(spec, (c.Null, c.Any)):
        result["nullable"] = True
    return result


def skeleton(spec):
    """Include required fields, using unmistakably unfinished scientific values."""
    if spec.nullable:
        return None
    if isinstance(spec, c.Obj):
        return {name: skeleton(child) for name, child in spec.fields.items() if name not in spec.optional}
    if isinstance(spec, c.OneOf):
        return skeleton(spec.options[0])
    if isinstance(spec, c.Arr):
        return []
    if isinstance(spec, c.RefT):
        return dict(collection="", id="", **({"version": None} if spec.pinned else {}))
    if isinstance(spec, c.Const):
        return deepcopy(spec.expected)
    if isinstance(spec, c.RequestVersion):
        return CONTRACT_VERSION
    if isinstance(spec, (c.Int, c.Bool)):
        return None
    if isinstance(spec, (c.Enum, c.Id, c.Str, c.Hash)):
        return ""
    raise TypeError(f"unsupported contract type {type(spec).__name__}")


def _identifier(value, name):
    if not valid_id(value):
        raise InvalidRequest(f"{name} must be a nonempty identifier", code="ASSISTANCE_INPUT")


def authoring_template(collection, *, packet_id, record_id=None, db=None):
    """Return an uncommitted create or current-record replacement envelope.

    Blank fields are intentional, not a valid or completed scientific assertion.
    Application-detail identity must be selected by the caller, since it shares
    the use's ID rather than allocating an independent record identity.
    """
    if collection not in c.BODY_SCHEMAS:
        raise InvalidRequest(f"unknown collection {collection!r}", code="ASSISTANCE_COLLECTION")
    _identifier(packet_id, "packet_id")
    if collection == "application_details" and record_id is None:
        raise InvalidRequest("application_details requires record_id equal to the existing use ID",
                             code="ASSISTANCE_IDENTITY")
    identifier = new_id(collection) if record_id is None else record_id
    _identifier(identifier, "record_id")
    current = db.head(collection, identifier) if db is not None and record_id is not None else None
    if current is not None and current.retired:
        raise InvalidRequest(f"{collection}:{identifier} is retired; identifiers are not reused",
                             code="ASSISTANCE_RETIRED", records=[current.pinned])
    if current is not None:
        if collection == "checks" and (current.body["role"] == "independent"
                                       or current.body["state"] == "complete"):
            audit_id = current.body["audit_id"]
            audit = db.head("audits", audit_id)
            protocol = audit.body["protocol_version"] if audit is not None else current.body["protocol_version"]
            target = current.body["target"]
            coherent = protocol == PROTOCOL_VERSION
            diagnostic = (f"stage2 status DB --audit {audit_id}" if coherent else
                          f"work list DB --audit {audit_id}")
            explanation = (
                f"checks:{current.id} v{current.version} cannot be replaced through a generic template "
                f"(audit_id={audit_id}, target={target['collection']}:{target['id']}, "
                f"protocol={protocol}, reviewer={current.body['reviewer']}). "
                "Existing examinations are preserved; saved reasoning is integrated through the audit workflow. ")
            if current.body["state"] != "complete":
                explanation += (
                    "This independent draft remains unfinished. Continue its assigned review-response and "
                    "submission workflow; it is not completed integration evidence. ")
            elif coherent:
                explanation += (
                    "Inspect the existing Stage 2 status and assignment. If integration is pending, use ordinary "
                    "integration preparation and submission. Use --correct only when correcting an already "
                    "completed current integration, with explicit coordinator task IDs from that status or assignment. "
                    "The check's completed state does not establish the integration status. "
                    "Changed or stale scientific inputs follow the existing affected-work path. "
                    "Reuse adequate saved reasoning for the unchanged question; integration alone does not "
                    "repair a missing or partial examination. ")
            else:
                explanation += (
                    "Inspect the existing work and use its protocol-compatible work prepare --mode reconcile "
                    "and work submit route with the returned batch scaffold. Reuse adequate saved reasoning for "
                    "the unchanged question; reconciliation alone does not repair a missing or partial examination. "
                    "Changed or stale scientific inputs follow the existing affected-work path. ")
            raise ConflictError(explanation + f"Inspect with: {diagnostic}.",
                                code="ASSISTANCE_CHECK_WORKFLOW", records=[current.pinned],
                                retry={"command": diagnostic, "check_ref": current.pinned,
                                       "audit_id": audit_id, "target": target,
                                       "protocol_version": protocol, "reviewer": current.body["reviewer"]})
        if collection == "observations" or (collection == "source_reviews"
                                            and current.body["decision"] == "accepted"):
            target = current.body.get("target")
            if not isinstance(target, dict) or target.get("collection") not in ("items", "parts"):
                target = db.heads("papers")[0].ref
            packet_command = (f"get DB --target {target['collection']}:{target['id']} "
                              "--mode author --out PACKET.json")
            template_command = (f"template DB --collection {collection} --packet PACKET_ID "
                                "--out TEMPLATE.json")
            submit_command = ("compare DB --batch BATCH.json" if collection == "observations" else
                              "source review DB --request BATCH.json")
            if collection == "observations":
                explanation = (
                    "This observation is immutable history. For a note-only correction, create a "
                    "new observation for the same target using the saved judgment and evidence with "
                    "the corrected note. Omit --id; submit through compare. A fresh packet does not "
                    "permit replacement. ")
            else:
                explanation = (
                    "This accepted source review is immutable history. Create a new review with "
                    "corrected rationale, reusing the saved judgment and current source pins, and "
                    "submit through source review. If a known current proof boundary should use it, "
                    "refresh that boundary's author packet and update only source_review_ref to the "
                    "new accepted pin through apply. Use the existing proof_boundaries template for "
                    "that specific boundary; preserve the previous accepted review. ")
            explanation += (
                "For note/rationale-only corrections with unchanged source and judgment, reuse "
                "adequate saved source inspection. Use an available current author packet; request "
                "one only when needed. Do not copy unsupported judgments or stale source pins. "
                "Changed scientific inputs follow the existing affected-work rules. "
                "Omit --id for the new template. Use its emitted template member as BATCH.json, "
                "not the enclosing template/body_shape/note wrapper. "
                f"Guidance: {template_command}; {submit_command}. "
                f"Only if a current author packet is needed: {packet_command}.")
            raise ConflictError(explanation, code="ASSISTANCE_SOURCE_WORKFLOW",
                                records=[current.pinned],
                                retry={"command": template_command, "targets": [target], "mode": "author",
                                       "packet_command": packet_command, "submit_command": submit_command})
        from .acceptance import _guard_changes, _read_set_conflicts
        from .packets import source_context_digest
        packet = db.packet(packet_id)
        target = current.ref if collection in ("papers", "items", "parts", "audits") else current.body.get("target")
        if not isinstance(target, dict) or target.get("collection") not in ("items", "parts"):
            target = current.ref if collection in ("papers", "items", "parts", "audits") else db.heads("papers")[0].ref
        edit_mode = ("primary" if collection in ("audits", "checks") else
                     "reconcile" if collection == "findings" else "author")
        retry = {"command": f"get DB --target {target['collection']}:{target['id']} --mode {edit_mode} --out PACKET.json",
                 "targets": [target], "mode": edit_mode}
        manifest = packet["manifest"] if packet else {}
        allowed_modes = ("author", "primary", "reconcile") if collection == "findings" else ("author", "primary")
        authorized = (manifest.get("mode") in allowed_modes and not manifest.get("work")
                      and current.ref in manifest.get("write_scope", [])
                      and current.pinned in manifest.get("read_set", []))
        if not authorized:
            raise ConflictError(f"the packet cannot authorize this current replacement; request a current {edit_mode} packet",
                                code="ASSISTANCE_PACKET", records=[current.pinned], retry=retry)
        conflicts = []
        _read_set_conflicts(db, manifest, conflicts)
        if conflicts or _guard_changes(db, manifest) or manifest["source_context_digest"] != source_context_digest(db):
            raise ConflictError("the packet's inputs changed; refresh it before editing current contents",
                                code="ASSISTANCE_PACKET", records=conflicts, retry=retry)
        body = deepcopy(current.body)
        entry = skeleton(c.EDIT_REPLACE)
        entry["expected_version"] = current.version
    else:
        body = skeleton(c.BODY_SCHEMAS[collection])
        if collection == "application_details":
            body["use_id"] = identifier
        entry = skeleton(c.EDIT_CREATE)
    entry.update(collection=collection, id=identifier, body=body)
    batch = skeleton(c.BATCH)
    batch.update(request_id=new_id("request"), packet_id=packet_id, edits=[entry])
    note = (f"Uncommitted {entry['op']} template. " +
            ("Edit only the intended fields in the saved current body. " if current is not None else
             "Fill blank scientific fields and references before submission. ") +
            "All displayed fields are required unless listed as optional; nullable does not mean optional.")
    if collection == "audits":
        note += (" Excluding an item removes that result and its parts from required work. "
                 "Keep an unavailable proof of a requested result in scope as a source limitation "
                 "or unresolved examination; missing material alone does not authorize narrowing the request.")
    if collection == "findings":
        note += " " + FINDING_CARD_NOTE
    return {"template": batch, "body_shape": describe(c.BODY_SCHEMAS[collection]), "note": note}


ROLE_REFERENCES = {
    "primary": ("primary-checker.md", "mathematical-checking.md", "evidence-and-verdicts.md"),
    "independent": ("independent-checker.md", "mathematical-checking.md", "evidence-and-verdicts.md"),
    "reconcile": ("reconciler.md", "evidence-and-verdicts.md"),
}


def worker_guidance(mode, *, composition=False):
    guidance = _response_guidance(mode)
    guidance["reference_files"] = list(ROLE_REFERENCES[mode])
    if (mode == "primary" and composition) or mode == "independent":
        guidance["examination_note"] = (
            "Extent is coverage, not outcome. After examining all assigned supplied material, including a proof "
            "omission (outcome=gap), use whole_unit and empty omissions. proof_gap is a primary finding category. "
            "Assessed external unavailability may finish inconclusive. For unexamined assigned material, "
            "including necessary unreadable passages, use partial and name it in omissions. "
            "Populate the generated scaffold rows you return, preserving their fields and types. "
            "For each returned composition row, set extent to the actual coverage and keep omissions a string, "
            "empty only when no assigned material remains unexamined. "
            "Preserve adverse reasoning and limitations. For a new response, leave conditions empty unless "
            "naming a restriction explicitly listed in the applicable scopes.conditions; copy such entries verbatim. "
            "This field is not a summary of the supplied setup. "
            "If support needs an additional restriction, explain it in reasoning and do not mark the unchanged question supported. "
            "Do not remove a substantive restriction from the reasoning to obtain support. Never clear omissions for acceptance. "
            + ("Put conclusion concerns in judgment reasoning and outcome, others in coverage_note. " if mode == "independent" else
               "Put defects and uncertainty in reasoning or findings. ") +
            "No proof, repair or counterexample construction is required. Unrelated discoveries do not expand "
            "scope; relevant dependencies may need coordinator attention.")
    if mode == "primary" and composition:
        guidance["examination_note"] += (
            " Assess important applications together; distinguish meaningful local outcomes and missing suppliers. "
            "Local checks and coverage rows are optional; do not invent omitted-proof routes.")
    if mode == "independent":
        guidance["evidence_note"] = (
            "Optional source-navigation.json locates packet anchors by source and version. "
            "Index entries assign no additional review. Only packet-registered IDs belong in evidence_refs. "
            "Other inspected material may be cited by traceable locator in reasoning or coverage_note "
            "without binding evidence or establishing support. Fix harmless citation formatting locally. "
            "If support relies on newly consumed evidence, ask the coordinator to capture it. "
            "For source-only work, request context extension for the unchanged question. "
            "For an assigned route, request a fresh packet for that route with the evidence attached. "
            "Name the resulting packet. Reuse permitted reasoning and examine only unexamined or "
            "materially changed material, or leave support unresolved.")
    if mode == "primary":
        guidance["authoring_note"] = (
            "The coordinator alone writes the shared database. Source-based local drafts may precede graph IDs. "
            "Shared source/setup text and uncertainty notes can reach independent reviewers; keep examiner "
            "diagnoses in reasoning or findings, preserving source conditions and limitations. "
            "Report a missing dependency by its source locator in reasoning or a separate draft; "
            "do not invent unknown typed references. A missing graph identity alone is not a mathematical gap.")
    return guidance


def _response_guidance(mode):
    """Describe only this role's response interface, with no assignment data.

    This replaces full contract manuals in routine dispatch. In particular the
    independent branch cannot access task decomposition, draft pins or outcomes.
    """
    if mode == "independent":
        # Explain the existing exposure field alongside the judgment interface.
        return {"mode": mode, "judgment_shape": describe(c.JUDGMENT),
                "exposure_report_shape": describe(c.EXPOSURE_REPORT),
                "source_target_template": skeleton(c.SOURCE_TARGET),
                "canonical_target_collections": {kind: list(collections)
                                                 for kind, collections in c.CHECK_TARGETS.items()},
                "source_target_example": {
                    "kind": "composition",
                    "target": {"source_anchor_id": "<supplied statement or proof anchor ID>",
                               "description": "The supplied reasoning for the requested conclusion, including any omission."}},
                "note": "Use the scaffold without adding top-level fields; required nullable fields stay present. "
                        "Answer the exact neutral question and preserve its question_id; the enclosing theorem "
                        "supplies context. "
                         "The scaffold's source target is mapped by the script to that exact assignment. "
                         "Delivery may also include matching original source pages, source-only images and role reference files. "
                         "Source-only excludes primary judgments, not original sources. "
                         "In exposure_report, none_known means no known exposure to disallowed mathematical opinions, "
                         "not verified isolation. Neutral file names, paths, identifiers and administrative status with "
                         "no mathematical judgment do not by themselves change that status. Use possible_exposure "
                         "when content actually encountered contains or may contain disallowed opinions, including "
                         "judgment-bearing names, and explain the specific uncertainty in the existing note. "
                         "Source-only continuation may reuse the same reviewer's "
                         "source-only work or its explicitly assigned predecessor's original source-only work, identified "
                         "by the existing handoff note. For source-only work, primary opinions remain disallowed; "
                         "other reviewers' judgments are disallowed outside that assigned lineage. A continuation label "
                         "cannot clear real exposure. A declared supplied route remains permitted without becoming "
                         "source-only review. Reuse readable evidence; "
                         "if a consequential symbol remains unreadable, identify the local limitation or seek clarification. "
                        "Replace the example's anchor placeholder and author all scientific fields. "
                        "The coordinator maps your unchanged response. Explain a prerequisite defect that "
                        "undermines the assigned conclusion in that conclusion’s reasoning and outcome. "
                        "Put other prerequisite concerns in coverage_note. Do not silently add hypotheses. "
                        "Context extension keeps the same obligation. Disclose out-of-scope targets "
                        "without expanding the assignment. Explain unresolved judgments."}
    if mode == "primary":
        return {"mode": mode, "response_shape": describe(c.WORK_PRIMARY_RESPONSE),
                "optional_finding_example": _finding_example(),
                "finding_card_note": FINDING_CARD_NOTE,
                "note": "Use assigned task IDs; required nullable fields stay present. "
                        "For source_fidelity, compare the exact saved claim and its formulas with the "
                        "source using result, note and evidence_refs; keep consequential PDF mathematics "
                        "needs_attention unless verified under the existing source-inspection standard, "
                        "naming the expression and source in note; "
                        "check uses state, outcome, reasoning and its check fields. Do not fill source rows as checks. "
                        "Use the assigned packet task and its target/question to map saved answers by task ID, not an ID prefix. "
                        "Return only examined rows; leave unmatched work pending. "
                        "Author the judgments. Finding rows create new issues. After an accepted submission, "
                        "retain unchanged finding IDs from receipt.changed entries with collection=findings, "
                        "even if the reused packet predates them; cite them in reasoning and leave new findings empty. "
                        "record_map and existing_check_refs are not finding-ID fields. An atomically rejected "
                        "submission committed no findings: retain its adverse concerns on retry. Add only "
                        "materially distinct concerns; keep no-defect observations in reasoning. A renewed "
                        "check alone does not resolve a finding."}
    if mode == "reconcile":
        from .controller import INTEGRATION_RESPONSE
        return {"mode": mode, "response_shape": describe(INTEGRATION_RESPONSE),
                "optional_finding_example": _finding_example(),
                "finding_card_note": FINDING_CARD_NOTE,
                "note": "Use the integration scaffold's unit task IDs; scripts select current opinion references. "
                         "Assess disputed reasoning under the exact claim, hypotheses, definitions and regime; agreement and labels are not decisive. "
                         "For a disputed printed symbol, use available source evidence; PDF character positions or the saved formula alone do not settle it. "
                         "Keep unresolved source readings uncertain; correct established mistranscriptions, preserving faithful source text and distinguishing reviewer errors from manuscript defects. "
                         "Explain acceptance, rejection or uncertainty before the whole-unit judgment. Integration alone needs no new examination. "
                         "Use the candidate matching scaffold task_id in integration_task_ids; decision_context supplies existing records when available, without requiring another packet read. "
                         "Return only authored integrations; omit undecided rows. An unresolved decision needs an authored rationale. "
                         "Use adopt_independent to adopt the saved independent conclusion, adopt_primary to "
                         "retain the saved primary conclusion, agree for compatible opinions, or unresolved. "
                         "For adopt aliases, omit successor_checks or leave it empty; scripts select the saved opinions. "
                         "Canonical primary_revised and independent_revised remain accepted for existing responses "
                         "and explicit saved-check selection. "
                         "Put a newly established material finding in the optional top-level findings using the example "
                         "and the task IDs of integrations included in this response; scripts link current opinions. "
                         "Do not duplicate an existing finding for the same concern. Omit findings when none is new; "
                         "a gap or unresolved decision alone need not create one. "
                         "Include accepted conditions in a new finding. If an accepted correction changes an existing finding’s claim, consequence, or proposed repair, "
                         "use review reconcile to amend the sentence that makes that assertion, even if the severity stays the same or another card gives the condition. "
                         "Keep accurate fields and carry the correction into already identified affected rationales or conclusions. "
                         "A rationale does not update those records. Reuse saved reasoning, preserving surviving grounds, original opinions, history, unresolved consequences and coverage limits. "
                         "For completed current integrations with unchanged scientific inputs, use documented --correct --task. "
                         "Add no source pass, dependency search, read-back round or reviewer solely to apply an established correction; existing affected-work rules govern materially changed or unexamined content. "
                        "Stage 2 generates the submission envelope. If response_dispositions are listed, explain "
                        "how the preserved extra rows are handled, retaining material unresolved concerns. "
                        "Do not fabricate an independent examination to repair a peripheral response field."}
    raise InvalidRequest(f"unknown assistance mode {mode!r}", code="ASSISTANCE_MODE")


def _finding_example():
    """Optional scientific content; this example is never a required response row."""
    return {"target": {"collection": "arguments", "id": "<assigned target ID>"},
            "category": "inconclusive", "description": "<the new material concern>",
            "evidence_refs": [], "related_task_ids": ["<related task ID>"],
            "existing_check_refs": [], "affected_uses": [],
            "impact_reason": "<its consequence for the assigned conclusion>"}


def _opinion(record, pin):
    """Reference material from the named version, never a new check or verdict."""
    return {"ref": deepcopy(pin), **{field: deepcopy(record.body[field]) for field in (
        "target", "kind", "role", "reviewer", "state", "outcome", "reasoning", "conditions",
        "evidence_refs", "next_action", "supersedes")},
        **{key: deepcopy(record.body[key]) for key in ("extent", "omissions") if key in record.body}}


def _partial_primary_predecessors(derivation, assessment, tasks):
    """Current partial opinions needed by these pending coherent primary tasks."""
    if derivation.audit.body["protocol_version"] != PROTOCOL_VERSION:
        return []
    pending = {row["id"] for row in assessment["obligations"]
               if row["required"] and not row["satisfied"] and row["role"] == "primary"
               and row["kind"] == "composition"}
    assigned = {(task["target"]["collection"], task["target"]["id"]): task
                for task in tasks if task["id"] in pending and task["role"] == "primary"
                and task["kind"] == "composition" and task["action"] == "check"}
    candidates = []
    for info in assessment["judgments"].values():
        task = assigned.get((info["target"]["collection"], info["target"]["id"]))
        if task is None or info["audit_id"] != assessment["audit_id"] \
                or info["role"] != "primary" or info["kind"] != "composition" \
                or info["state"] != "complete" or info["freshness"] != "current" \
                or info.get("extent") != "partial" or info["superseded"]:
            continue
        record = derivation.snap.get(info["ref"])
        if record is not None and not record.retired:
            candidates.append((task, info["ref"]))
    return candidates


def _decision_context_index(db, read_set):
    """Resolve delivered versions once, without reading live heads or closure."""
    records, by_ref, specs = {}, {}, {}
    collections = {"items", "parts", "arguments", "target_specs", "scopes", "findings", "reconciliations"}
    for pin in read_set:
        key = (pin["collection"], pin["id"], pin["version"])
        if pin["collection"] not in collections or key in records:
            continue
        record = db.version(*key)
        if record is None or record.retired:
            continue
        records[key] = record
        by_ref.setdefault(key[:2], []).append(record)
        if record.collection == "target_specs":
            target = record.body["target"]
            specs.setdefault((target["collection"], target["id"]), []).append(record)
    return records, by_ref, specs


def _reconciliation_context(target, index, *, derivation, assessment, argument_findings=None):
    """Optional local facts, with currentness supplied by the existing assessment."""
    records, by_ref, specs = index
    context, limits = {"target": deepcopy(target)}, []

    def unique(ref):
        matches = by_ref.get((ref["collection"], ref["id"]), ())
        if len(matches) != 1:
            limits.append(f"{ref['collection']}:{ref['id']} has absent or ambiguous delivered versions.")
            return None
        return matches[0]

    def pinned(pin):
        return records.get((pin["collection"], pin["id"], pin["version"]))

    record = unique(target)
    statement_target = target if target["collection"] in ("items", "parts") else None
    if record is not None:
        context["target_ref"] = deepcopy(record.pinned)
        if record.collection == "arguments":
            statement_target = record.body["target"]
    statement = (record if record is not None and record.collection in ("items", "parts") else
                 unique(statement_target) if statement_target is not None and statement_target != target else None)
    scope_ids = []
    if record is not None and record.body.get("scope_id"):
        scope_ids.append(record.body["scope_id"])
    if statement is not None:
        context.update(statement_ref=deepcopy(statement.pinned), statement=deepcopy(statement.body["statement"]))
        owner_id = statement.body.get("item_id") or statement.body.get("owner_id")
        owner = unique({"collection": "items", "id": owner_id}) if owner_id else statement
        if owner is not None:
            context["owner_ref"] = deepcopy(owner.pinned)
    # An explicit formulation pin stays meaningful even when the unversioned
    # statement has several delivered versions. Do not select one as its head.
    exact = specs.get((statement_target["collection"], statement_target["id"]), ()) if statement_target else ()
    if len(exact) > 1:
        limits.append("Exact target specification is ambiguous within the delivered read set.")
    elif exact:
        spec = exact[0]
        formulation = {"ref": deepcopy(spec.pinned), "target": deepcopy(spec.body["target"]), "state": spec.body["state"]}
        exact_statement = spec.body["statement"]
        if spec.body.get("statement_ref"):
            formulation["statement_ref"] = deepcopy(spec.body["statement_ref"])
            saved = pinned(spec.body["statement_ref"])
            if exact_statement is None and saved is not None:
                exact_statement = saved.body["statement"]
        if exact_statement is not None:
            if statement is None or exact_statement != statement.body["statement"]:
                formulation["statement"] = deepcopy(exact_statement)
        else:
            limits.append("The exact target formulation is absent from the delivered read set.")
        context["exact_formulation"] = formulation
        if spec.body.get("scope_id"):
            scope_ids.append(spec.body["scope_id"])
    if not exact and statement is not None and statement.body.get("scope_id"):
        scope_ids.append(statement.body["scope_id"])

    ancestry, content = [], {"conditions": [], "binders": [], "assumptions": []}
    seen_scopes = set()
    for scope_id in dict.fromkeys(scope_ids):
        chain = set()
        while scope_id:
            if scope_id in chain:
                limits.append("Delivered scope ancestry is cyclic.")
                break
            chain.add(scope_id)
            if scope_id in seen_scopes:
                break
            scope = unique({"collection": "scopes", "id": scope_id})
            if scope is None:
                break
            seen_scopes.add(scope_id)
            ancestry.append({"ref": deepcopy(scope.pinned), "parent_id": scope.body["parent_id"]})
            for field, entries in content.items():
                for value in scope.body[field]:
                    existing = next((entry for entry in entries if entry["value"] == value), None)
                    if existing is None:
                        existing = {"value": deepcopy(value), "scope_refs": []}
                        entries.append(existing)
                    existing["scope_refs"].append(deepcopy(scope.pinned))
            scope_id = scope.body["parent_id"]
    if ancestry:
        context.update(scope_ancestry=ancestry, **{key: value for key, value in content.items() if value})

    relations = [(target, "direct_target")]
    if statement_target is not None and statement_target != target:
        relations.append((statement_target, "argument_statement"))
    findings = []
    for related, relation in relations:
        key = f"{related['collection']}:{related['id']}"
        current = {finding.id: finding.pinned for finding in derivation.findings_by_target.get(key, ())}
        supplied = (argument_findings if relation == "argument_statement" and argument_findings is not None
                    else (pinned(pin) for pin in current.values()))
        for delivered in supplied:
            if (delivered is None or delivered.body["audit_id"] != assessment["audit_id"]
                    or delivered.body["target"] != related):
                continue
            fields = ("target", "lifecycle", "category", "severity", "description", "impact_reason", "resolution",
                      "evidence_refs", "check_refs")
            row = {"ref": deepcopy(delivered.pinned), "relation": relation,
                   **{field: deepcopy(delivered.body[field]) for field in fields if field in delivered.body}}
            status = (derivation.review_display.displays.get(delivered.id)
                      if current.get(delivered.id) == delivered.pinned else None)
            row["review_display"] = deepcopy(status) if status is not None else {"status": "unavailable"}
            if status is None:
                limits.append("A delivered finding has no cached review display classification; no current conclusion is inferred.")
            findings.append(row)
    if findings:
        context["findings"] = findings

    integrations = []
    for task in assessment["obligations"]:
        if task["kind"] != "reconciliation" or task["target"] != target:
            continue
        saved = assessment["constituents"].get(task["id"], {})
        row = {"task_id": task["id"], "satisfied": task["satisfied"],
               **{field: deepcopy(saved[field]) for field in ("state", "freshness", "disputed", "evidence_limitation") if field in saved}}
        refs = saved.get("check_refs", [])
        row["judgment_refs"] = [deepcopy(pin) for pin in refs if pinned(pin) is not None]
        if len(row["judgment_refs"]) != len(refs):
            limits.append("Selected integration references are absent from the delivered read set.")
        if task["satisfied"] and saved.get("state") == "complete" and saved.get("freshness") == "current" \
                and not saved.get("unaccounted") and len(refs) == 1 and pinned(refs[0]) is not None:
            rec = pinned(refs[0])
            row["current_reconciliation"] = {"ref": deepcopy(rec.pinned),
                **{field: deepcopy(rec.body[field]) for field in ("target", "decision", "rationale")}}
        integrations.append(row)
    if integrations:
        context["integrations"] = integrations
    if limits:
        context["projection_limits"] = list(dict.fromkeys(limits))
    return context


def coordinator_guidance(db, manifest, *, assessed=None, include_context=True):
    """Candidate identities from the authorized read set; never dispatch to a blind worker.

    ``assessed`` may reuse ``derive_full``'s (derivation, assessment) result.
    Reconciliation uses its existing freshness and independence reducers rather
    than inventing a parallel notion of eligible evidence.
    Internal validation may omit the unused context projection.
    """
    mode = manifest["mode"]
    tasks = manifest.get("work", {}).get("tasks", ())
    readable = {(p["collection"], p["id"], p["version"]) for p in manifest["read_set"]}
    result = {"mode": mode, "packet_id": manifest["packet_id"], "draft_candidates": []}
    for task in tasks:
        for pin in task.get("draft_refs", ()):
            if (pin["collection"], pin["id"], pin["version"]) not in readable:
                continue
            record = db.version(pin["collection"], pin["id"], pin["version"])
            if record is None or record.collection != "checks" or record.body["state"] != "draft":
                continue
            result["draft_candidates"].append({"task_id": task["id"], **_opinion(record, pin)})
    audit_id = manifest.get("work", {}).get("audit_id")
    renewal_checks = []
    if mode == "primary":
        assigned = {(t["target"]["collection"], t["target"]["id"], t["kind"]): t
                    for t in tasks if t["action"] == "check" and t["role"] == "primary"}
        for pin in manifest["read_set"]:
            if pin["collection"] != "checks":
                continue
            record = db.version("checks", pin["id"], pin["version"])
            if record is None or record.retired:
                continue
            body = record.body
            task = assigned.get((body["target"]["collection"], body["target"]["id"], body["kind"]))
            if task is not None and body["audit_id"] == audit_id and body["role"] == "primary" \
                    and body["state"] == "complete":
                renewal_checks.append((task, pin))
    if mode != "reconcile" and not renewal_checks:
        return result
    if not audit_id:
        raise InvalidRequest("coordinator guidance requires an audit work assignment", code="ASSISTANCE_AUDIT")
    if assessed is None:
        from .assessment import derive_full
        assessed = derive_full(db, audit_id=audit_id)
    derivation, assessment = assessed
    if assessment["audit_id"] != audit_id or assessment["revision"] != db.max_revision():
        raise InvalidRequest("coordinator guidance needs the current assessment for this audit",
                             code="ASSISTANCE_SNAPSHOT")
    if renewal_checks:
        partial_pins = {(pin["id"], pin["version"]) for _, pin in
                        _partial_primary_predecessors(derivation, assessment, tasks)}
        candidates = []
        for task, pin in renewal_checks:
            info = assessment["judgments"].get(f"checks:{pin['id']}")
            if info is None or info["ref"] != pin or info["superseded"] \
                    or (info["freshness"] not in ("needs_review", "historical")
                        and (pin["id"], pin["version"]) not in partial_pins):
                continue
            record = db.version("checks", pin["id"], pin["version"])
            candidate = {"task_id": task["id"], **_opinion(record, pin)}
            from .work import _recovery
            recovery = _recovery(derivation, [pin], [])
            if recovery:
                candidate["recovery"] = recovery
            candidates.append(candidate)
        if candidates:
            result["renewal_candidates"] = candidates
            result["renewal_note"] = (
                "These completed checks have changed inputs or leave current examination coverage partial. "
                "Their pinned opinions are reference material, not new proof credit. Pass only the needed "
                "predecessor context to the assigned primary checker. Examine only changed or unexamined "
                "material, or explicitly correct misclassified coverage when the saved examination establishes it. "
                "Author the successor with explicit supersedes; do not infer whole-unit coverage. "
                "Preserve negative outcomes, conditions and reasoning unless the examiner explicitly revises "
                "them. Submit the response unchanged; keep this inventory out of independent delivery.")
    if mode != "reconcile":
        return result
    rows = {}
    coherent = derivation.audit.body["protocol_version"] == "coherent-proof-audit/1"
    finding_refs = manifest.get("work", {}).get("argument_statement_finding_refs")
    argument_findings, context_index = None, None
    if coherent and include_context:
        context_index = _decision_context_index(db, manifest["read_set"])
        if finding_refs is not None:
            records = dict(context_index[0])
            argument_findings = {}
            for argument_id, pins in finding_refs.items():
                argument_findings[argument_id] = supplied = []
                for pin in pins:
                    key = pin["collection"], pin["id"], pin["version"]
                    if key not in records:
                        records[key] = derivation.snap.version(*key)
                    record = records[key]
                    if record is not None and not record.retired:
                        supplied.append(record)
    from .coherent import unit_targets
    units = [(task["target"], unit_targets(derivation.snap, task["target"]))
             for task in tasks if coherent and task["kind"] == "reconciliation"]

    def candidate(target):
        key = (target["collection"], target["id"])
        return rows.setdefault(key, {"target": deepcopy(target), "primary_checks": [], "independent_checks": [],
                                     "primary_opinions": [], "independent_opinions": [],
                                     "required_other_opinions": []})

    for info in assessment["judgments"].values():
        pin = info["ref"]
        if (pin["collection"], pin["id"], pin["version"]) not in readable \
                or info["audit_id"] != audit_id or info["state"] != "complete" \
                or info["freshness"] != "current" or info["superseded"]:
            continue
        if coherent and not derivation.integration_eligible(info):
            continue
        if not coherent and info["role"] == "independent" and not derivation.independent_usable(info):
            continue
        row = candidate(info["target"])
        row[f"{info['role']}_checks"].append(deepcopy(pin))
        record = db.version("checks", pin["id"], pin["version"])
        row[f"{info['role']}_opinions"].append(_opinion(record, pin))
        if info["role"] == "independent" and record.body["response_id"]:
            response = db.head("responses", record.body["response_id"])
            if response and (response.body.get("pending_judgments") or response.body["coverage_note"].strip()):
                row.setdefault("retained_concerns", []).append({"response_ref": response.pinned,
                    "pending_judgments": response.body.get("pending_judgments", []),
                    "coverage_note": response.body["coverage_note"],
                    "intake_diagnostics": response.body.get("intake_diagnostics", []),
                    "original_blob": response.body["original_blob"]})
        if info["role"] == "independent":
            for unit, members in units:
                if info["target"] == unit or info["target"] not in members:
                    continue
                owner = candidate(unit)
                owner["required_other_opinions"].append({**_opinion(record, pin),
                    "freshness": info["freshness"], "superseded": info["superseded"], "exposure": info["exposure"]})
                for concern in row.get("retained_concerns", []):
                    if concern not in owner.setdefault("retained_concerns", []):
                        owner["retained_concerns"].append(concern)
    # Reconciliation validation requires every accepted opinion on the exact
    # target, including an explicitly superseded predecessor. Inclusion records
    # the history; it does not make that opinion current or qualifying support.
    from .validation import _response_covers
    visible_targets = {(collection, identifier) for collection, identifier, _ in readable}
    for info in (() if coherent else assessment["judgments"].values()):
        target, pin = info["target"], info["ref"]
        if info["role"] != "independent" or info["audit_id"] != audit_id \
                or info["response_state"] != "accepted" \
                or (target["collection"], target["id"]) not in visible_targets:
            continue
        check = derivation.snap.get(pin)
        response = derivation.responses.get(check.body["response_id"]) if check else None
        if response is None or not _response_covers(derivation.snap, response, target):
            continue
        row = candidate(target)
        if pin in row["independent_checks"]:
            continue
        if (pin["collection"], pin["id"], pin["version"]) not in readable:
            row["missing_required_opinion_count"] = row.get("missing_required_opinion_count", 0) + 1
            row["next_action"] = "This read set omits required accepted opinions; obtain a complete reconciliation packet or report a packet-selection limitation."
            continue
        record = db.version("checks", pin["id"], pin["version"])
        row["required_other_opinions"].append({**_opinion(record, pin),
            "freshness": info["freshness"], "superseded": info["superseded"], "exposure": info["exposure"]})
    result["reconciliation_candidates"] = []
    # One template for the role, rather than repeating its fields per target.
    # No evidence, target, decision or rationale is selected for the coordinator.
    result["reconciliation_row_template"] = skeleton(c.BODY_SCHEMAS["reconciliations"])
    result["reconciliation_row_template"]["audit_id"] = audit_id
    for key in sorted(rows):
        row = rows[key]
        for field in ("primary_checks", "independent_checks"):
            row[field].sort(key=lambda pin: (pin["id"], pin["version"]))
        for field in ("primary_opinions", "independent_opinions"):
            row[field].sort(key=lambda entry: (entry["ref"]["id"], entry["ref"]["version"]))
        row["required_other_opinions"].sort(key=lambda entry: (entry["ref"]["id"], entry["ref"]["version"]))
        row["has_both_roles"] = bool(row["primary_checks"] and row["independent_checks"])
        if coherent and include_context and row["target"]["collection"] in ("items", "parts", "arguments"):
            supplied = argument_findings.get(row["target"]["id"], ()) if argument_findings is not None else None
            row["decision_context"] = _reconciliation_context(
                row["target"], context_index, derivation=derivation, assessment=assessment,
                argument_findings=supplied)
        result["reconciliation_candidates"].append(row)
    if coherent:
        result["note"] = ("These are current eligible opinions on each exact unit. Scripts attach their references "
            "when the integration scaffold is submitted. Compare the reasoning and conditions, preserve retained "
            "concerns, and state unresolved disagreements. Use adopt_independent or adopt_primary for the adopted "
            "side, with successor_checks empty or omitted. Matching outcome labels alone do not establish agreement.")
        return result
    result["note"] = "primary_checks and independent_checks are current eligible evidence on the exact target. " \
        "required_other_opinions are accepted historical or otherwise nonqualifying opinions that validation " \
        "also requires in the authored independent_checks list; their inclusion does not restore current support. " \
        "has_both_roles records role presence only. Even matching outcome labels require an authored comparison " \
        "of reasoning and conditions; they never establish an agree decision. " \
        "Keep disagreement and explicit succession; author the decision, rationale and any successor_checks. " \
        "Parent, group and use checks are not interchangeable. Acceptance still validates the submitted row."
    return result


def mapping_template(*, source_packet_id, mapping_packet_id, response_id, judgment_indexes=()):
    """Keep worker packet A distinct from private mapping authorization packet B."""
    for name, value in (("source_packet_id", source_packet_id), ("mapping_packet_id", mapping_packet_id),
                        ("response_id", response_id)):
        _identifier(value, name)
    indexes = list(judgment_indexes)
    if any(type(index) is not int or index < 0 for index in indexes) or len(set(indexes)) != len(indexes):
        raise InvalidRequest("judgment_indexes must be distinct nonnegative integers", code="ASSISTANCE_INPUT")
    template = skeleton(c.MAPPING_REQUEST)
    template.update(request_id=new_id("request"), packet_id=mapping_packet_id, response_id=response_id)
    template["entries"] = [dict(skeleton(c.MAPPING_REQUEST.fields["entries"].inner), judgment_index=index)
                           for index in indexes]
    return {"source_packet_id": source_packet_id, "mapping_packet_id": mapping_packet_id,
            "template": template, "entry_shape": describe(c.MAPPING_REQUEST.fields["entries"].inner),
            "note": "A is the original source-only worker packet; preserve its response unchanged. "
                    "B is the private current coordinator packet authorizing mapped targets in its read set. "
                    "Choose each target and source-overlap rationale explicitly. Mapping never changes the "
                    "worker's kind, outcome, reasoning, evidence or reviewed scope."}
