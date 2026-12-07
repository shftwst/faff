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
    const needsApproval = approval || confirmationOfPermission;
    const mixed = /needs-human\s*:/i.test(text) && !/^needs-human\s*:/i.test(text.trim()) && prContent;
    const authoringProblem = mixed || (needsApproval && prContent) ? 'split objective PR facts from the human approval requirement'
        : humanOnly && (prContent || entry || recordedApproval) ? 'checkable facts and entry preconditions must not be tagged human-only' : null;
    const stage = needsApproval ? 'approval' : entry ? 'entry' : prContent ? 'pr-content' : 'build';
    return { verification_stage: stage, pr_content: prContent, approval_required: needsApproval,
        human_deferral_allowed: humanOnly && !needsApproval && !recordedApproval && !prContent && !entry, authoring_problem: authoringProblem };
}
