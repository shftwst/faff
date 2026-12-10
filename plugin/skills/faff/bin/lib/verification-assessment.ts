// === region:governance — shared assessment facts and deterministic verification outcomes ===
import { readFileSync } from 'node:fs';

export type Assessment = {
  purpose: 'delivery' | 'workflow'; kind: 'machine' | 'human-qa' | 'approval';
  alignment: 'consistent' | 'conflict'; evidence: 'satisfied' | 'violated' | 'unavailable';
  conflict?: { requirement_ref: string; scope_ref: string };
};
export type VerificationStatus = 'passed' | 'failed' | 'unverified' | 'spec-conflict' | 'approval-pending' | 'qa-pending' | 'workflow-obligation';
type Action = 'continue' | 'fix-work' | 'obtain-evidence' | 'revise-spec' | 'obtain-approval' | 'defer-qa' | 'record-workflow';
export type Decision = {status:VerificationStatus;passed:boolean;action:Action};
const object = (v:unknown):v is Record<string,unknown> => v!==null && typeof v==='object' && !Array.isArray(v);
const nonempty = (v:unknown):v is string => typeof v==='string' && v.trim()!=='';
function member<T extends string>(v:unknown,values:readonly T[]):v is T { return typeof v==='string' && values.some(item=>item===v); }

export function parseAssessment(value:unknown):Assessment {
  if (!object(value) || Object.keys(value).some(key=>!['purpose','kind','alignment','evidence','conflict'].includes(key)) ||
    !member(value.purpose,['delivery','workflow']) || !member(value.kind,['machine','human-qa','approval']) ||
    !member(value.alignment,['consistent','conflict']) || !member(value.evidence,['satisfied','violated','unavailable'])) throw new Error('assessment needs closed purpose, kind, alignment and evidence facts');
  const result:Assessment={purpose:value.purpose,kind:value.kind,alignment:value.alignment,evidence:value.evidence};
  if (value.alignment==='conflict') {
    const c=value.conflict;
    if (!object(c) || Object.keys(c).length!==2 || !nonempty(c.requirement_ref) || !nonempty(c.scope_ref)) throw new Error('a spec conflict needs requirement_ref and scope_ref');
    result.conflict={requirement_ref:c.requirement_ref,scope_ref:c.scope_ref};
  } else if (value.conflict!==undefined) throw new Error('consistent assessment must not carry a conflict');
  return result;
}

export function decideAssessment(input:unknown):Decision {
  const a=parseAssessment(input);
  const result=(status:VerificationStatus,action:Action):Decision=>({status,passed:status==='passed',action});
  if (a.purpose==='workflow') return result('workflow-obligation','record-workflow');
  if (a.alignment==='conflict') return result('spec-conflict','revise-spec');
  if (a.evidence==='violated') return result('failed','fix-work');
  if (a.evidence==='satisfied') return result('passed','continue');
  if (a.kind==='approval') return result('approval-pending','obtain-approval');
  if (a.kind==='human-qa') return result('qa-pending','defer-qa');
  return result('unverified','obtain-evidence');
}

export function assessmentViolation(row:unknown):string|null {
  if (!object(row) || row.assessment===undefined) return null;
  try {
    const a=parseAssessment(row.assessment),decision=decideAssessment(a);
    if (row.passed!==decision.passed) return 'passed contradicts the assessment decision';
    const methods=Array.isArray(row.verifications)?row.verifications:[];
    if (a.kind==='machine' && methods.some(m=>object(m)&&m.kind==='human')) return 'machine evidence cannot carry a human method';
    if (a.kind==='human-qa' && row.human_only!==true) return 'human QA must be declared by the source criterion';
    if (a.kind==='machine' && typeof row.verified==='string' && /^\s*needs human verification\s*:/i.test(row.verified)) return 'machine evidence must describe its observation, not claim human verification is required';
    return null;
  } catch(error) { return error instanceof Error?error.message:String(error); }
}

export function cmdAssessVerification(args:string[]):number {
  if (args.length) { process.stderr.write('usage: faff verification assess < assessment.json\n');return 2; }
  try {
    const value:unknown=JSON.parse(readFileSync(0,'utf8'));
    console.log(JSON.stringify(Array.isArray(value)?value.map(decideAssessment):decideAssessment(value)));
    return 0;
  } catch(error) { process.stderr.write(`faff verification assess: ${error instanceof Error?error.message:String(error)}\n`);return 2; }
}

export function assessmentReviewGate(file:string):{action:'revise';assessments:Decision[]}|null {
  const values:unknown=JSON.parse(readFileSync(file,'utf8'));
  const decisions=(Array.isArray(values)?values:[values]).map(decideAssessment);
  return decisions.some(d=>d.status==='spec-conflict'||d.status==='workflow-obligation')?{action:'revise',assessments:decisions}:null;
}
