"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.criterionPolicy = criterionPolicy;
// === region:governance — verification stage and human-deferral boundaries ===
function criterionPolicy(text, humanOnly = false) {
    const prContent = /\b(?:PR|pull[ -]request)(?:['’]s)?\s+(?:description|body)\b/i.test(text) || /\b(?:PR|pull[ -]request)\s+(?:(?:must|shall|should)\s+)?(?:describe|list|record|include|document|contain|state|mention)\w*\b/i.test(text);
    const entry = /\bbefore\s+(?:starting|creating|beginning)\s+(?:(?:the|this)\s+)?(?:branch|build|implementation|work)\b/i.test(text) || /\bbefore\s+(?:(?:the|this)\s+)?(?:branch|build|implementation|work)\s+(?:start(?:s|ed)?|begins?|began)\b/i.test(text);
    const approval = /\b(?:approval|sign[- ]off|consent)\s+(?:is|remains)\s+(?:required|pending|outstanding)\b/i.test(text) || /^(?:needs-human:\s*)?approval:\s*/i.test(text.trim()) || /\b(?:requires?|awaits?|pending)\s+(?:(?:human|owner|reviewer|operator)\s+)?(?:approval|sign[- ]off|consent)\b/i.test(text) || /\b(?:human|product[ -]owner|operator|reviewer|owner)\b.{0,100}\b(?:approv(?:e|es)|signs?\s+off|consents?|authoris(?:e|es)|authoriz(?:e|es))\b/i.test(text);
    const confirmationOfPermission = /\b(?:human|product[ -]owner|operator|reviewer|owner)\b.{0,60}\bconfirm\w*\b.{0,100}\b(?:boundary|permission|consent|approv\w*|authoris\w*|authoriz\w*)\b/i.test(text);
    const recordedApproval = /\b(?:approved|signed[ -]off|authorised|authorized|permission was granted|consent was given)\b/i.test(text);
    const trackerFact = /\b(?:tickets?|issues?)\b.{0,220}\b(?:exist\w*|content|description|entries|filed|created|relations?|links?|blockers?)\b/i.test(text) || /\btracker\b.{0,100}\b(?:content|description|entries|relations?|links?|tickets?|issues?)\b/i.test(text);
    const workflowFollowup = /^(?:needs-human:\s*)?(?:(?:both|all|the|these|two|\d+)\s+){0,2}follow[- ]up tickets?\b/i.test(text.trim()) && /\b(?:exist\w*|filed|created)\b/i.test(text) && !/\b(?:when|API|endpoint|webhook|command|button|system|service)\b/i.test(text);
    const needsApproval = approval || confirmationOfPermission;
    const mixed = /needs-human\s*:/i.test(text) && !/^needs-human\s*:/i.test(text.trim()) && (prContent || trackerFact);
    const authoringProblem = workflowFollowup ? 'keep follow-up filing obligations outside DONE; retain them in Follow-up tickets and the caller scope record' : mixed || (needsApproval && (prContent || trackerFact)) ? 'split checkable facts from the human approval requirement'
        : humanOnly && (prContent || trackerFact || entry || recordedApproval) ? 'checkable facts and entry preconditions must not be tagged human-only' : null;
    const stage = needsApproval ? 'approval' : entry ? 'entry' : prContent ? 'pr-content' : 'build';
    return { verification_stage: stage, pr_content: prContent, approval_required: needsApproval,
        human_deferral_allowed: humanOnly && !needsApproval && !recordedApproval && !prContent && !trackerFact && !entry, authoring_problem: authoringProblem };
}
