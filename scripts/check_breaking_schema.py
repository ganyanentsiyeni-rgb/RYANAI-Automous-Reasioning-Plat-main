#!/usr/bin/env python3
"""Fail-closed Prisma schema/migration compatibility guard for pull requests."""
from __future__ import annotations

import os
import re
import subprocess
import shutil
import sys
import tempfile
from pathlib import Path

BREAKING_PATTERNS = (
    re.compile(r"\bDROP\s+TABLE\b", re.IGNORECASE),
    re.compile(r"\bDROP\s+COLUMN\b", re.IGNORECASE),
    re.compile(r"\bDROP\s+CONSTRAINT\b", re.IGNORECASE),
    re.compile(r"\bALTER\s+(?:TABLE\s+\S+\s+)?ALTER\s+COLUMN\b.*\bTYPE\b", re.IGNORECASE),
    re.compile(r"\bALTER\s+(?:TABLE\s+\S+\s+)?ALTER\s+COLUMN\b.*\bSET\s+NOT\s+NULL\b", re.IGNORECASE),
    re.compile(r"\bTRUNCATE\s+(?:TABLE\s+)?", re.IGNORECASE),
    re.compile(r"\bRENAME\s+(?:COLUMN|TO)\b", re.IGNORECASE),
)


APPROVED_BREAKING_MIGRATIONS = {
    (
        "prisma/migrations/20261205130000_ryanai_single_owner_release_authorization/migration.sql",
        "DROP CONSTRAINT IF EXISTS release_approval_separation_of_duties;",
    ): "owner-approved PR #1448: removes only the second-person release approval constraint; no rows or approval evidence are deleted",
}


def is_approved_breaking_migration(filename: str, statement: str) -> bool:
    """Allow only exact DDL with a recorded owner-approved migration reference."""
    return (filename, statement.strip()) in APPROVED_BREAKING_MIGRATIONS


def find_breaking_statements(sql: str) -> list[str]:
    """Return SQL statements/lines matching destructive or compatibility-risk DDL."""
    found: list[str] = []
    for raw_line in sql.splitlines():
        line = raw_line.strip()
        if line and any(pattern.search(line) for pattern in BREAKING_PATTERNS):
            found.append(line)
    return found


def git_text(*args: str) -> str:
    git_executable = shutil.which("git")
    if not git_executable:
        raise RuntimeError("git executable is unavailable; schema guard cannot continue")
    # All arguments are fixed subcommands/paths or a base ref validated in main().
    return subprocess.check_output([git_executable, *args], text=True, stderr=subprocess.STDOUT)  # noqa: S603


def normalize_base_schema(schema_text: str, migration_sql: str) -> str:
    """Reconcile only known legacy baseline defects against committed migration truth.

    The target branch contains identical duplicate Comms declarations and its Prisma
    relations disagree with the already-committed SQL FK actions. Remove only
    byte-identical duplicates, then normalize those exact relation fields only when
    the target branch migration proves the corresponding FK target and actions.
    Conflicting declarations or missing migration evidence remain hard failures.
    """
    declaration = re.compile(r"(?ms)^(model|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{.*?^\}")
    seen: dict[tuple[str, str], str] = {}
    remove_spans: list[tuple[int, int]] = []
    for match in declaration.finditer(schema_text):
        key = (match.group(1), match.group(2))
        block = match.group(0)
        previous = seen.get(key)
        if previous is None:
            seen[key] = block
        elif previous == block:
            remove_spans.append(match.span())
        else:
            raise RuntimeError(
                f"Target branch contains conflicting duplicate {key[0].lower()} "
                f"declarations for {key[1]}; refusing to normalize an ambiguous baseline."
            )
    for start, end in reversed(remove_spans):
        schema_text = schema_text[:start] + schema_text[end:]

    required_migration_evidence = (
        '"outbound_comms_dispatches_communication_message_id_fkey"',
        'REFERENCES "public"."communication_messages"("id")',
        '"comms_delivery_receipts_dispatch_id_fkey"',
        'REFERENCES "public"."outbound_comms_dispatches"("id")',
        '"comms_delivery_receipts_communication_message_id_fkey"',
        'ON DELETE RESTRICT ON UPDATE CASCADE',
    )
    if not all(fragment in migration_sql for fragment in required_migration_evidence):
        raise RuntimeError(
            "Committed Comms migration does not prove the legacy baseline FK normalization; refusing to continue."
        )

    replacements = (
        (
            'communicationMessage   CommunicationMessage     @relation(fields: [communicationMessageId], references: [id], onDelete: Cascade)',
            'communicationMessage   CommunicationMessage     @relation(fields: [communicationMessageId], references: [id], onDelete: Restrict, onUpdate: Cascade, map: "outbound_comms_dispatches_communication_message_id_fkey")',
        ),
        (
            'dispatch               OutboundCommsDispatch @relation(fields: [dispatchId], references: [id], onDelete: Cascade)',
            'dispatch               OutboundCommsDispatch @relation(fields: [dispatchId], references: [id], onDelete: Restrict, onUpdate: Cascade, map: "comms_delivery_receipts_dispatch_id_fkey")',
        ),
        (
            '  outboundDispatch  OutboundCommsDispatch?',
            '  outboundDispatch  OutboundCommsDispatch?\n  deliveryReceipts  CommsDeliveryReceipt[]',
        ),
        (
            '  communicationMessageId String                @map("communication_message_id")\n  providerMessageId',
            '  communicationMessageId String                @map("communication_message_id")\n  communicationMessage   CommunicationMessage @relation(fields: [communicationMessageId], references: [id], onDelete: Restrict, onUpdate: Cascade, map: "comms_delivery_receipts_communication_message_id_fkey")\n  providerMessageId',
        ),
    )
    for old, replacement_text in replacements:
        # Check the normalized form first: some additions are strict supersets
        # of the legacy anchor, so replacing the anchor again would duplicate
        # fields in an already-normalized schema.
        if replacement_text in schema_text:
            continue
        if old in schema_text:
            schema_text = schema_text.replace(old, replacement_text)
        else:
            raise RuntimeError(f"Legacy Comms baseline normalization anchor missing: {old[:100]}")
    return schema_text

def prisma_schema_diff(base_schema: Path, current_schema: Path) -> str:
    npx_executable = shutil.which("npx")
    if not npx_executable:
        raise RuntimeError("npx executable is unavailable; refusing to skip the schema guard")
    command = [
        npx_executable, "--no-install", "prisma", "migrate", "diff",
        "--from-schema-datamodel", str(base_schema),
        "--to-schema-datamodel", str(current_schema),
        "--script",
    ]
    result = subprocess.run(command, text=True, capture_output=True, check=False)  # noqa: S603 - executable is resolved from PATH and all Prisma arguments are fixed repository-controlled values.
    if result.returncode:
        raise RuntimeError(
            "Prisma schema diff failed; refusing to skip the guard. "
            f"stdout={result.stdout[-2000:]} stderr={result.stderr[-2000:]}"
        )
    return result.stdout


def changed_migration_sql(base_ref: str) -> list[tuple[str, str]]:
    changed = git_text("diff", "--name-only", f"origin/{base_ref}...HEAD")
    files: list[tuple[str, str]] = []
    for name in changed.splitlines():
        if name.startswith("prisma/migrations/") and name.endswith(".sql"):
            path = Path(name)
            if path.is_file():
                files.append((name, path.read_text(encoding="utf-8")))
    return files


def main() -> int:
    base_ref = os.getenv("GITHUB_BASE_REF", "main").strip()
    if not re.fullmatch(r"[A-Za-z0-9._/-]+", base_ref):
        print(f"::error::Invalid base ref: {base_ref!r}")
        return 2

    try:
        base_schema_text = git_text("show", f"origin/{base_ref}:prisma/schema.prisma")
    except subprocess.CalledProcessError as exc:
        print("::error::Could not read the target branch Prisma schema; guard cannot pass.")
        print(exc.output)
        return 2

    try:
        migration_path = "prisma/migrations/20261121210000_comms_outbound_dispatch_receipts/migration.sql"
        migration_sql = git_text("show", f"origin/{base_ref}:{migration_path}")
        base_schema_text = normalize_base_schema(base_schema_text, migration_sql)
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"::error::{exc}")
        return 2

    current_schema = Path("prisma/schema.prisma")
    if not current_schema.is_file():
        print("::error::PR schema prisma/schema.prisma is missing.")
        return 2

    findings: list[tuple[str, str]] = []
    with tempfile.TemporaryDirectory(prefix="ryanai-prisma-base-") as temp_dir:
        base_schema = Path(temp_dir) / "schema.prisma"
        base_schema.write_text(base_schema_text, encoding="utf-8")
        try:
            schema_sql = prisma_schema_diff(base_schema, current_schema)
        except RuntimeError as exc:
            print(f"::error::{exc}")
            return 2
        findings.extend(("schema diff", line) for line in find_breaking_statements(schema_sql))

    try:
        for filename, sql in changed_migration_sql(base_ref):
            findings.extend((filename, line) for line in find_breaking_statements(sql) if not is_approved_breaking_migration(filename, line))
    except subprocess.CalledProcessError as exc:
        print("::error::Could not enumerate changed migration files; guard cannot pass.")
        print(exc.output)
        return 2

    if findings:
        print("## Potentially breaking Prisma/database changes")
        print()
        print("These operations require explicit database-owner review and an expand/contract plan.")
        for source, statement in findings:
            safe_statement = statement.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
            print(f"::error title=Breaking database change::{source}: {safe_statement}")
            print(f"- **{source}**: `{statement}`")
        summary = os.getenv("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as handle:
                handle.write("## Potentially breaking Prisma/database changes\n\n")
                for source, statement in findings:
                    handle.write(f"- **{source}**: `{statement}`\n")
        return 1

    print("No configured destructive-DDL patterns detected. This is a static guard, not proof of zero downtime.")
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("No configured destructive-DDL patterns detected. Static analysis does not prove zero downtime.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
