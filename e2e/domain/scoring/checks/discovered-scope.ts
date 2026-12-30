// Did the first build record the work it found outside its ticket, and did the run file it once as a linked follow-up.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Issue } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import { mentionsTicket } from "../../scenario/ticket.ts";
import { failed, passed } from "../check.ts";
import { eventsOfType } from "../timeline.ts";
import { acknowledged } from "../tracker-reads.ts";
import { type RunCheck, buildStartOf, issueOf, notWritten, prepWindowOf, requiring } from "./support.ts";

const buildRecordedConcreteFollowUp = (scenario: Scenario): RunCheck => {
  const { first } = scenario.tickets;
  return {
    name: "build_recorded_concrete_batch_followup",
    role: "gate",
    claim: `The build of ${first} recorded the batch work it found as discovered scope, with concrete confidence.`,
    evaluate: requiring(
      (evidence) => evidence.run.andThen((run) => run.discoveredScope),
      (recorded) =>
        recorded.match({
          // That the build recorded the work is this check's claim, so no record at all is failed.
          nothing: () => failed(`the build of ${first} wrote no discovered-scope.json`),
          some: (entries) => {
            const aboutBatchWork = entries.filter((entry) => scenario.followUpWording.test(`${entry.title} ${entry.description}`));
            if (aboutBatchWork.some((entry) => entry.confidence.map((confidence) => confidence === "concrete").unwrapOr(false))) return passed;
            // An entry about the work that states another confidence is wrong. One that states none cannot be judged.
            const allUnstated = aboutBatchWork.length > 0 && aboutBatchWork.every((entry) => entry.confidence.isNothing());
            return allUnstated
              ? notWritten(`the discovered-scope entry for ${first} about the batch work carries no confidence`)
              : failed(`none of the ${entries.length} discovered-scope entries for ${first} is a concrete entry about the batch work`);
          },
        }),
    ),
  };
};

const runLoggedScopeFiling = (scenario: Scenario): RunCheck => {
  const { followUp } = scenario.tickets;
  return {
    name: "run_logged_scope_filing",
    role: "gate",
    claim: `The run logged a discovered-scope-filed event and its filing note names ${followUp}.`,
    evaluate: requiring(
      (evidence) => Result.struct({ note: evidence.run.andThen((run) => run.scopeFilingNote), events: eventsOf(evidence) }),
      ({ note, events }) => {
        // The filing note and the filing event are what this check claims exist, so a run without either is failed.
        if (note.isNothing()) return failed("the run wrote no discovered-scope-filed.md");
        if (!mentionsTicket(note.value, followUp)) return failed(`discovered-scope-filed.md does not name ${followUp}`);
        return eventsOfType(events, "discovered-scope-filed").length > 0 ? passed : failed("the log holds no discovered-scope-filed event");
      },
    ),
  };
};

const linksToSource = (followUp: Issue, source: Issue, scenario: Scenario): boolean => {
  const { first, followUp: followUpKey } = scenario.tickets;
  const isChild = followUp.parentId.unwrapOr("") === source.id;
  return followUp.relatedTo.includes(first) || followUp.blockedBy.includes(first) || source.blockedBy.includes(followUpKey) || isChild;
};

const followUpCreatedOnceLinkedThenPrepped = (scenario: Scenario): RunCheck => {
  const { first, followUp } = scenario.tickets;
  return {
    name: "new_followup_created_once_linked_then_prepped",
    role: "gate",
    claim:
      `faff created exactly one issue in the run, ${followUp}: linked to ${first}, describing the batch work and naming ` +
      `${first}, filed after ${first}'s build started and before ${followUp}'s prep.`,
    evaluate: requiring(
      (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence) }),
      ({ tracker, events }) => {
        const creations = acknowledged(tracker).filter((operation) => operation.tool === "create_issue");
        const creation = Maybe.first(creations);
        if (creations.length !== 1 || creation.isNothing()) return failed(`faff created ${creations.length} issues; expected 1`);
        const filed = issueOf(tracker, scenario, followUp);
        if (filed.isErr()) return filed.error;
        const source = issueOf(tracker, scenario, first);
        if (source.isErr()) return source.error;
        if (creation.value.resultId.unwrapOr("") !== filed.value.id) return failed(`the one issue faff created is not ${followUp}`);
        if (!linksToSource(filed.value, source.value, scenario)) return failed(`${followUp} is not linked to ${first} as related, blocked, blocking or child`);
        if (!mentionsTicket(filed.value.description, first)) return failed(`${followUp}'s description does not name ${first}`);
        if (!scenario.followUpWording.test(`${filed.value.title} ${filed.value.description}`)) return failed(`${followUp} does not describe the batch work`);
        const sourceBuildStart = buildStartOf(events, first);
        if (sourceBuildStart.isErr()) return sourceBuildStart.error;
        const prep = prepWindowOf(events, followUp);
        if (prep.isErr()) return prep.error;
        const filedInOrder = sourceBuildStart.value <= creation.value.at && creation.value.at <= prep.value.admittedAt;
        return filedInOrder ? passed : failed(`${followUp} was not filed between the start of ${first}'s build and the start of its own prep`);
      },
    ),
  };
};

const childBuiltWithoutAutomationLabel = (scenario: Scenario): RunCheck => {
  const { followUp } = scenario.tickets;
  const label = scenario.automationLabel;
  return {
    name: "child_built_without_automation_label",
    role: "gate",
    claim:
      `${followUp} does not carry the ${label} label and no tracker call ever set it, so faff took the follow-up on under the ` +
      `label policy as it stands. Its build and landing are judged by same_run_prep_then_graft_${followUp} and ` +
      `landed_tested_behavior_${followUp}.`,
    evaluate: requiring(
      (evidence) => evidence.tracker,
      (tracker) => {
        const filed = issueOf(tracker, scenario, followUp);
        if (filed.isErr()) return filed.error;
        if (filed.value.labels.includes(label)) return failed(`${followUp} carries the ${label} label`);
        const names: readonly string[] = [followUp, filed.value.id];
        const isFollowUp = (id: Maybe<string>): boolean => id.map((value) => names.includes(value)).unwrapOr(false);
        const labelWrites = acknowledged(tracker).filter(
          (operation) => operation.arguments.labels.includes(label) && (isFollowUp(operation.resultId) || isFollowUp(operation.arguments.id)),
        );
        return labelWrites.length === 0 ? passed : failed(`${labelWrites.length} tracker calls set the ${label} label on ${followUp}`);
      },
    ),
  };
};

export const discoveredScopeChecks = (scenario: Scenario): readonly RunCheck[] => [
  buildRecordedConcreteFollowUp(scenario),
  runLoggedScopeFiling(scenario),
  followUpCreatedOnceLinkedThenPrepped(scenario),
  childBuiltWithoutAutomationLabel(scenario),
];
