import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePowerShell, resolvePowerShellConfig, resolvePowerShellConfigForRegistration } from './powershell.js';
vi.mock('node:child_process',async original=>({...await original<typeof import('node:child_process')>(),spawnSync:vi.fn()}));
vi.mock('node:fs',async original=>({...await original<typeof import('node:fs')>(),existsSync:vi.fn()}));
beforeEach(()=>{vi.mocked(existsSync).mockReturnValue(false);vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','');vi.spyOn(process,'platform','get').mockReturnValue('win32');});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();vi.resetAllMocks();});
const result=(stdout:string,status=0)=>({stdout,stderr:'',status} as ReturnType<typeof spawnSync>);
// Model native spawnSync deadlines without waiting for a real cold start.
const timedResult=(stdout:string,elapsedMs:number,timeout?:number):ReturnType<typeof spawnSync>=>
  timeout && elapsedMs > timeout
    ? {...result(''),status:null,signal:'SIGTERM',error:Object.assign(new Error('spawnSync ETIMEDOUT'),{code:'ETIMEDOUT'})}
    : result(stdout);
const slashes=(file:unknown)=>String(file).replaceAll('\\','/');
describe('PowerShell discovery',()=>{
  it('finds an unverified registration candidate on PATH without spawning any process on Windows',()=>{
    vi.stubEnv('PATH','D:/Empty;;"D:/PATH"');
    vi.mocked(existsSync).mockImplementation(file=>slashes(file)==='D:/PATH/pwsh.exe');
    const hint=resolvePowerShellConfigForRegistration();
    expect({...hint,executable:slashes(hint.executable)}).toEqual({executable:'D:/PATH/pwsh.exe',unverified:true});
    expect(spawnSync).not.toHaveBeenCalled();
  });
  it.each([
    {override:'D:/override/pwsh.exe',existing:['D:/override/pwsh.exe','D:/PATH/pwsh.exe'],expected:'D:/override/pwsh.exe'},
    {override:'D:/missing.exe',existing:['D:/PATH/pwsh.exe','C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'],expected:'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'},
    {override:'',existing:['D:/PATH/pwsh.exe','C:/Programs/PowerShell/7/pwsh.exe'],expected:'D:/PATH/pwsh.exe'},
    {override:'',existing:['C:/Programs/PowerShell/7/pwsh.exe','C:/Local/Microsoft/WindowsApps/pwsh.exe'],expected:'C:/Programs/PowerShell/7/pwsh.exe'},
    {override:'',existing:['C:/Local/Microsoft/WindowsApps/pwsh.exe'],expected:'C:/Local/Microsoft/WindowsApps/pwsh.exe'},
  ])('preserves candidate precedence with override $override and $existing',({override,existing,expected})=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH',override);
    vi.stubEnv('SystemRoot','C:/Windows');
    vi.stubEnv('ProgramFiles','C:/Programs');
    vi.stubEnv('LOCALAPPDATA','C:/Local');
    vi.stubEnv('PATH','D:/PATH');
    vi.mocked(existsSync).mockImplementation(file=>existing.includes(slashes(file)));
    expect(resolvePowerShellConfigForRegistration().executable.replaceAll('\\','/')).toBe(expected);
    expect(spawnSync).not.toHaveBeenCalled();
  });
  it.each(['linux','win32'] as const)('reports missing registration paths on %s without version probes',platform=>{
    vi.spyOn(process,'platform','get').mockReturnValue(platform);
    vi.mocked(spawnSync).mockReturnValue(result('',1));
    expect(()=>resolvePowerShellConfigForRegistration()).toThrow(/candidate is unavailable/);
    expect(vi.mocked(spawnSync).mock.calls.every(([,args])=>!args?.includes('-EncodedCommand'))).toBe(true);
  });
  it('resolves a bare override on PATH without probing or discovering other pwsh candidates',()=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','custom-pwsh');
    vi.stubEnv('PATH','D:/Tools');vi.stubEnv('PATHEXT','.COM;.EXE');
    vi.mocked(existsSync).mockImplementation(file=>slashes(file)==='D:/Tools/custom-pwsh.exe');
    expect(slashes(resolvePowerShellConfigForRegistration().executable)).toBe('D:/Tools/custom-pwsh.exe');
    expect(spawnSync).not.toHaveBeenCalled();
  });
  it('keeps the which lookup for registration on POSIX',()=>{
    vi.spyOn(process,'platform','get').mockReturnValue('linux');
    vi.mocked(existsSync).mockImplementation(file=>String(file)==='/usr/bin/pwsh');
    vi.mocked(spawnSync).mockReturnValue(result('/usr/bin/pwsh\n'));
    expect(resolvePowerShellConfigForRegistration()).toEqual({executable:'/usr/bin/pwsh',unverified:true});
    expect(spawnSync).toHaveBeenCalledExactlyOnceWith('which',['pwsh'],expect.objectContaining({timeout:5000}));
  });
  it.each([
    {platform:'win32' as const,edition:'Desktop',major:5,minor:1,version:'5.1.19041'},
    {platform:'win32' as const,edition:'Core',major:7,minor:5,version:'7.5.2'},
    {platform:'linux' as const,edition:'Core',major:7,minor:5,version:'7.5.2'},
  ])('detects $edition on $platform after a 5.5 s cold validation',({platform,...version})=>{
    vi.spyOn(process,'platform','get').mockReturnValue(platform);
    if(version.edition==='Core')vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','D:/Tools/pwsh.exe');
    vi.mocked(spawnSync).mockImplementation((file,_args,options)=>
      String(file).toLowerCase().endsWith('where.exe') ? result('',1) : timedResult(JSON.stringify(version),5500,options?.timeout));
    expect(resolvePowerShellConfig()).toMatchObject({edition:version.edition,version:version.version});
  });
  it('detects Windows PowerShell 5.1 just before the 15 s validation deadline',()=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','missing-pwsh.exe');
    vi.mocked(spawnSync).mockImplementation((file,_args,options)=>String(file)==='missing-pwsh.exe'
      ? result('',1) : timedResult('{"edition":"Desktop","major":5,"minor":1,"version":"5.1.19041"}',14999,options?.timeout));
    expect(resolvePowerShellConfig()).toMatchObject({edition:'Desktop',version:'5.1.19041'});
  });
  it.each([
    {platform:'win32' as const,edition:'Desktop',major:5,minor:1},
    {platform:'win32' as const,edition:'Core',major:7,minor:5},
    {platform:'linux' as const,edition:'Core',major:7,minor:5},
  ])('reports $edition on $platform unavailable beyond the 15 s validation deadline',({platform,...version})=>{
    vi.spyOn(process,'platform','get').mockReturnValue(platform);
    if(version.edition==='Core')vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','D:/Tools/pwsh.exe');
    vi.mocked(spawnSync).mockImplementation((file,_args,options)=>
      String(file).toLowerCase().endsWith('where.exe') ? result('',1) : timedResult(JSON.stringify(version),15001,options?.timeout));
    expect(()=>resolvePowerShellConfig()).toThrow(/PowerShell is unavailable.*ETIMEDOUT/);
  });
  it('validates an explicit override at each launch without using where',()=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','D:/Tools/pwsh.exe');
    vi.mocked(spawnSync).mockReturnValue(result('{"edition":"Core","major":7,"version":"7.5.2"}'));
    expect(resolvePowerShellConfig()).toMatchObject({executable:'D:/Tools/pwsh.exe',edition:'Core',version:'7.5.2'});
    expect(resolvePowerShell()).toBe('D:/Tools/pwsh.exe');expect(spawnSync).toHaveBeenCalledTimes(2);
  });
  it('prefers PATH pwsh over Windows PowerShell',()=>{
    vi.mocked(spawnSync).mockImplementation(file=>result(String(file).toLowerCase().endsWith('where.exe')?'D:/PATH/pwsh.exe\r\n':'{"edition":"Core","major":8,"version":"8.0"}'));
    expect(resolvePowerShell()).toBe('D:/PATH/pwsh.exe');
    expect(spawnSync).toHaveBeenNthCalledWith(1,expect.stringMatching(/where\.exe$/i),['pwsh.exe'],expect.objectContaining({windowsHide:true,timeout:5000}));
  });
  it('uses Windows PowerShell 5.1 when no pwsh is usable',()=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','missing-pwsh.exe');
    vi.mocked(spawnSync).mockImplementation(file=>String(file)==='missing-pwsh.exe'?result('',1):result('{"edition":"Desktop","major":5,"minor":1,"version":"5.1.19041"}'));
    expect(resolvePowerShellConfig()).toMatchObject({executable:expect.stringMatching(/WindowsPowerShell[\\/]v1.0[\\/]powershell\.exe$/),edition:'Desktop',version:'5.1.19041'});
  });
  it('tries standard pwsh paths before 5.1',()=>{
    vi.stubEnv('ProgramFiles','C:/Program Files');vi.stubEnv('LOCALAPPDATA','C:/Users/probe/AppData/Local');
    vi.mocked(existsSync).mockImplementation(file=>String(file).replaceAll('\\','/').endsWith('/Microsoft/WindowsApps/pwsh.exe'));
    vi.mocked(spawnSync).mockImplementation(file=>String(file).endsWith('where.exe')?result('',1):result('{"edition":"Core","major":7}'));
    expect(resolvePowerShell().replaceAll('\\','/')).toBe('C:/Users/probe/AppData/Local/Microsoft/WindowsApps/pwsh.exe');
  });
  it('POSIX accepts pwsh only, without Windows-only flags',()=>{
    vi.spyOn(process,'platform','get').mockReturnValue('linux');
    vi.mocked(spawnSync).mockImplementation(file=>String(file)==='which'?result('/usr/bin/pwsh\n'):result('{"edition":"Core","major":7,"version":"7.5"}'));
    expect(resolvePowerShellConfig()).toMatchObject({executable:'/usr/bin/pwsh',args:['-NoProfile','-NonInteractive']});
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','powershell');
    vi.mocked(spawnSync).mockReturnValue(result('{"edition":"Desktop","major":5,"minor":1}'));
    expect(()=>resolvePowerShell()).toThrow(/PowerShell is unavailable/);
  });
  it.each([{edition:'Core',major:6},{edition:'Desktop',major:5,minor:0}])('rejects unsupported versions and never invokes bash (%j)',version=>{
    vi.stubEnv('PI_BACKGROUND_TASKS_PWSH','invalid.exe');
    vi.mocked(spawnSync).mockReturnValue(result(JSON.stringify(version)));
    expect(()=>resolvePowerShell()).toThrow(/Install PowerShell 7.*PI_BACKGROUND_TASKS_PWSH/);
    expect(vi.mocked(spawnSync).mock.calls.every(([file])=>!String(file).includes('bash'))).toBe(true);
  });
});
