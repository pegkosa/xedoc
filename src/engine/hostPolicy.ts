import { realpath } from 'node:fs/promises';
import { loadAdministratorPolicy,readMachinePolicy,resolvePolicy,assertPolicyAllows,buildPolicySandbox,type ResolvedEngineSettings,type MachineConfiguration,type UserEngineSettings } from './policy';
import type { ChatLifecycle } from '../chat/lifecycle';
export const ADMINISTRATOR_POLICY_PATH=process.platform==='win32'?'C:\\ProgramData\\Xedoc\\policy.json':process.platform==='darwin'?'/Library/Application Support/Xedoc/policy.json':'/etc/xedoc/policy.json';
export interface PolicyConfiguration extends MachineConfiguration { get<T>(key:string,fallback:T):T }
export class HostPolicy {
  private managed=false;
  resolved:ResolvedEngineSettings=resolvePolicy();
  constructor(private configuration:()=>PolicyConfiguration,private roots:()=>string[],private readonly administratorPath=ADMINISTRATOR_POLICY_PATH){}
  async refresh(user:UserEngineSettings={}):Promise<ResolvedEngineSettings>{
    const config=this.configuration();const administrator=await loadAdministratorPolicy(this.administratorPath,{optional:!this.managed});if(administrator)this.managed=true;
    this.resolved=resolvePolicy({maxSubAgents:config.get('maxSubAgents','Codex default'),...user},administrator,readMachinePolicy(config));return this.resolved;
  }
  authorize:NonNullable<ChatLifecycle['authorize']>=async(state,phase)=>{
    const resolved=await this.refresh();const cwd=await realpath(state.cwd);const roots=await Promise.all(this.roots().map(path=>realpath(path)));
    const scope={cwd,workspaceRoots:roots};
    assertPolicyAllows(resolved,{type:'model',model:state.settings.model});
    if(state.plan&&(state.settings.sandbox!=='read-only'||state.sandboxPolicy.type!=='readOnly'))throw new Error('Plan requires its read-only sandbox.');
    if(phase!=='resume'&&resolved.policy.highestMode!=='full-access'){
      const {inferMode}=await import('../chat/modes');const mode=inferMode(state.settings.sandbox,state.settings.approvalPolicy,state.settings.reviewer);
      if(mode)state.sandboxPolicy=buildPolicySandbox(resolved,mode,scope);
    }
    const sandbox=state.sandboxPolicy.type==='workspaceWrite'?{...state.sandboxPolicy,writableRoots:await Promise.all(state.sandboxPolicy.writableRoots.map(path=>realpath(path)))}:state.sandboxPolicy;
    assertPolicyAllows(resolved,{type:'turn',model:state.settings.model,settings:state.settings,sandbox,scope});delete state.policyError;
  };
}
