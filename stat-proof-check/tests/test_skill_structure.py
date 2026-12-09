"""Current role delivery, context limits, and separately retained legacy identity."""
import json
import re
import sys
import unittest
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parents[1]
REPO = SKILL_ROOT.parent
REFERENCES = SKILL_ROOT / "references"
sys.path.insert(0, str(SKILL_ROOT / "scripts"))
from paper_core import CORE_VERSION, PROTOCOL_VERSION
from paper_core.assistance import ROLE_REFERENCES, worker_guidance


class SkillStructureTests(unittest.TestCase):
    def test_current_release_surfaces_agree(self):
        skill = (SKILL_ROOT / "SKILL.md").read_text(encoding="utf-8")
        readme = (REPO / "README.md").read_text(encoding="utf-8")
        manifest = json.loads((SKILL_ROOT / "scripts/paper_core/bundle-manifest.json").read_text(encoding="utf-8"))
        skill_version = re.search(r'(?m)^\s+version: "([^"]+)"$', skill).group(1)
        self.assertEqual(re.search(r'(?m)^\| `stat-proof-check` \| v([^ |]+)', readme).group(1), skill_version)
        self.assertEqual(manifest["core_version"], CORE_VERSION)
        self.assertEqual(manifest["protocol_version"], PROTOCOL_VERSION)

    def test_legacy_runtime_keeps_its_own_identity(self):
        script = (SKILL_ROOT / "scripts/proofcheck.py").read_text(encoding="utf-8")
        examples = json.loads((SKILL_ROOT / "assets/templates/AUDIT_RECORD_EXAMPLES.json").read_text(encoding="utf-8"))
        report = (SKILL_ROOT / "assets/templates/FINAL_REPORT.md").read_text(encoding="utf-8")
        self.assertEqual(re.search(r'(?m)^SKILL_VERSION\s*=\s*"([^"]+)"', script).group(1), "1.5")
        self.assertEqual(examples["skill_version"], "1.5")
        self.assertEqual(examples["manifest_report_deliverables_example"]["protocol"]["skill_version"], "1.5")
        self.assertEqual(re.search(r'(?m)^- Skill version:\s+(\S+)', report).group(1), "1.5")

    def test_explicit_invocation_policy_is_retained(self):
        metadata = (SKILL_ROOT / "agents/openai.yaml").read_text(encoding="utf-8")
        self.assertRegex(metadata, r"allow_implicit_invocation:\s*false")
        skill = (SKILL_ROOT / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("Use only when explicitly invoked as $stat-proof-check", skill)

    def test_dispatch_contract_includes_scientific_core_without_coordinator_material(self):
        private = {"database-audit.md", "controller-workflow.md", "database-qualification.md",
                   "review-mapping.md", "coordinator-protocol.md", "graph-records.md"}
        for mode in ("primary", "independent"):
            guide = worker_guidance(mode)
            self.assertEqual(guide["reference_files"], list(ROLE_REFERENCES[mode]))
            self.assertTrue({"mathematical-checking.md", "evidence-and-verdicts.md"} <= set(guide["reference_files"]))
            self.assertFalse(private.intersection(guide["reference_files"]))
            for name in guide["reference_files"]:
                self.assertTrue((REFERENCES / name).is_file(), name)

    def test_routine_instructions_and_generated_shape_do_not_exceed_selected_baseline(self):
        historical_entry = 1130
        historical_shared_manuals = {
            "mathematical-checking.md": 1556,
            "evidence-and-verdicts.md": 2035,
        }
        historical_manuals = {
            "primary-checker.md": 232,
            "independent-checker.md": 440,
            **historical_shared_manuals,
        }
        entry_limit = 1357
        # Each profile has a fixed ceiling and a v3.3.5 unbound guide count.
        profiles = (
            ("Primary ordinary", "primary", False, 5038, 718),
            ("Primary composition", "primary", True, 5245, 925),
            ("Independent", "independent", False, 5292, 693),
        )

        entry = (SKILL_ROOT / "SKILL.md").read_text(encoding="utf-8")
        entry_count = len(entry.split())
        report_lines = [
            "Instruction length in whitespace-delimited units (deltas from v3.3.5)",
            f"Coordinator entry | {entry_count:,} / {entry_limit:,} ceiling | "
            f"v3.3.5 {historical_entry:,} | SKILL.md {entry_count:,} ({entry_count - historical_entry:+,})",
        ]
        overruns = []
        if entry_count > entry_limit:
            overruns.append(f"Coordinator entry (+{entry_count - entry_limit:,})")

        historical_shared_count = sum(historical_shared_manuals.values())
        for label, mode, composition, limit, historical_guide_count in profiles:
            guide = worker_guidance(mode, composition=composition)
            guide_count = len(json.dumps(guide, indent=2).split())
            count = guide_count
            components = []
            for name in ROLE_REFERENCES[mode]:
                manual_count = len((REFERENCES / name).read_text(encoding="utf-8").split())
                count += manual_count
                historical_count = historical_manuals.get(name)
                change = "new" if historical_count is None else f"{manual_count - historical_count:+,}"
                components.append(f"{name} {manual_count:,} ({change})")
            components.append(f"guide {guide_count:,} ({guide_count - historical_guide_count:+,})")

            historical_worker_count = (
                historical_shared_count + historical_manuals[f"{mode}-checker.md"] + historical_guide_count
            )
            report_lines.append(
                f"{label} | {count:,} / {limit:,} ceiling | v3.3.5 {historical_worker_count:,} "
                f"({count - historical_worker_count:+,}) | with entry {entry_count + count:,} "
                f"(v3.3.5 {historical_entry + historical_worker_count:,}) | {', '.join(components)}"
            )
            if count > limit:
                overruns.append(f"{label} (+{count - limit:,})")

        report_lines.append(
            "Excluded material includes packets, response scaffolds, on-demand references, "
            "reconciliation and host prompt histories."
        )
        report = "\n".join(report_lines)
        print(report)
        self.assertFalse(overruns, f"Instruction length exceeded in {', '.join(overruns)}\n{report}")

    def test_current_reference_links_resolve(self):
        names = set(sum((list(paths) for paths in ROLE_REFERENCES.values()), [])) | {
            "database-audit.md", "controller-workflow.md", "graph-records.md",
            "coordinator-protocol.md", "review-mapping.md", "database-compatibility.md", "supplied-route-review.md"}
        for path in [SKILL_ROOT / "SKILL.md", *(REFERENCES / name for name in names)]:
            for link in re.findall(r"\[[^\]]+\]\(([^)]+)\)", path.read_text(encoding="utf-8")):
                if "://" not in link and not link.startswith("#"):
                    self.assertTrue((path.parent / link.split("#", 1)[0]).exists(), (path.name, link))


if __name__ == "__main__":
    unittest.main()
