import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');
const [collect,deploy,recover] = source.split(/^  (?:deploy|recover):$/m);
const steps = deploy.split(/^      - /m).slice(1);
const step = id => steps.find(block=>block.includes('\n        id: '+id+'\n'));
const shell = block => block.split('        run: |\n')[1].replace(/^          /gm,'');

test('only the verified temporary Pages directory is uploaded', () => {
  const blocks = collect.split(/^      - /m);
  const pack = blocks.find(block => block.includes('id: pack\n'));
  const upload = blocks.find(block => block.includes('id: artifact\n'));
  assert.ok(blocks.indexOf(pack) > blocks.findIndex(block => block.includes('--publish-radar')));
  assert.ok(blocks.indexOf(upload) > blocks.indexOf(pack));
  for (const block of [pack,upload]) assert.match(block,/if: steps\.crawl\.outputs\.publish == 'true'/);
  assert.ok(pack.includes('node scripts/pack-site.mjs "$RUNNER_TEMP/shiji-pages"'));
  assert.ok(upload.includes('path: ${{ runner.temp }}/shiji-pages'));
});

test('one Pages artifact and at most one retry before the common readback and record steps', () => {
  assert.equal((source.match(/uses: actions\/upload-pages-artifact@/g)||[]).length,1);
  assert.equal((source.match(/uses: actions\/deploy-pages@/g)||[]).length,2);
  assert.doesNotMatch(deploy,/--catalog|--output|actions\/upload-pages-artifact/);
  assert.match(deploy,/steps\.republish\.outputs\.page_url \|\| steps\.publish\.outputs\.page_url/);
  const order=['current','publish','retry_guard','republish','readback','record'].map(id=>steps.indexOf(step(id)));
  assert.ok(order.every((index,i)=>index>=0 && (!i || index>order[i-1])));
  assert.match(step('publish'),/continue-on-error: true/);
  assert.match(step('retry_guard'),/if: steps\.publish\.outcome == 'failure'/);
  assert.match(step('republish'),/if: steps\.publish\.outcome == 'failure' && steps\.retry_guard\.outcome == 'success'/);
  assert.doesNotMatch(step('republish'),/continue-on-error/);
  assert.equal(step('publish').split('uses: ')[1],step('republish').split('uses: ')[1]);
  assert.match(step('readback'),/if: needs\.collect\.outputs\.snapshot_id != '' && \(steps\.publish\.outcome == 'success' \|\| steps\.republish\.outcome == 'success'\)/);
  assert.match(shell(step('readback')),/--verify-published "\$RADAR_SNAPSHOT_ID"/);
  assert.match(step('record'),/if: steps\.readback\.outcome == 'success'/);
  assert.match(shell(step('record')),/git add data\/radar-state\.json[\s\S]*git push origin HEAD:main/);
});

// Exercise the workflow's actual Bash guard without sleeping, reading real
// credentials, writing to the checkout or contacting the remote repository.
function runGuard(overrides={}) {
  const mocks = `
    sleep() { [ "$1" = 20 ] && waited=yes; }
    git() {
      case "$*" in
        'ls-remote --exit-code origin refs/heads/main')
          [[ "$waited" == yes && -n "$REMOTE" ]] || return 2
          printf '%s\\trefs/heads/main\\n' "$REMOTE" ;;
        'rev-parse HEAD') echo "$LOCAL" ;;
        *) return 2 ;;
      esac
    }
    node() { [[ "$1" == -p && "$2" == *site/data/radar.json* ]] && echo "$SAVED"; }
  `;
  return spawnSync('/bin/bash',['-eu','-c',mocks+shell(step('retry_guard'))],{
    encoding:'utf8',env:{PATH:'/nonexistent',REMOTE:'abc',LOCAL:'abc',RELEASE_SHA:'abc',
      RADAR_SNAPSHOT_ID:'slot1',SAVED:'slot1',...overrides}
  });
}

test('retry requires a fresh remote main check, the same checkout and the same snapshot', () => {
  const ok=runGuard();
  assert.equal(ok.status,0,ok.stderr);
  assert.match(ok.stdout,/::warning/);
  for(const changed of [{REMOTE:'def'},{REMOTE:''},{LOCAL:'def'},{RELEASE_SHA:''},{SAVED:'slot2'}]) {
    const result=runGuard(changed);
    assert.equal(result.status,1,JSON.stringify(changed));
    assert.match(result.stdout,/::error/);
  }
});

test('alerts distinguish collection, deployment, readback and persistence failures', () => {
  for(const [job,id,title] of [[collect,'crawl','采样失败'],[collect,'save','基线保存失败'],
    [collect,'pack','产物压缩失败'],[collect,'artifact','产物上传失败'],[deploy,'republish','Pages 补发失败'],
    [deploy,'readback','公开回读失败'],[deploy,'record','回读结果保存失败']]) {
    const alert=job.split(/^      - /m).find(block=>block.includes('if: failure()'));
    const script=shell(alert).replace(/\$\{\{ steps\.(\w+)\.outcome \}\}/g,(_,key)=>key===id?'failure':'skipped');
    const result=spawnSync('/bin/bash',['-eu','-c',script],{encoding:'utf8',env:{PATH:'/nonexistent'}});
    assert.equal(result.status,0,result.stderr);
    assert.ok(result.stdout.includes('::error title='+title+'::'),id);
  }
});

test('only a failed automatic deployment can schedule a publish-only recovery, once', () => {
  assert.doesNotMatch(collect+deploy,/actions: write/);
  assert.match(recover,/actions: write/);
  assert.doesNotMatch(recover,/checkout|contents: write|GITHUB_TOKEN:/);
  assert.match(recover,/github\.event_name == 'schedule'.*github\.event_name == 'workflow_dispatch' && inputs\.external_slot != ''/);
  assert.match(recover,/inputs\.replay_snapshot == ''/);
  assert.match(recover,/needs\.deploy\.result == 'failure'/);
  function run(overrides) {
    const mocks = `
      sleep() { [[ $1 == 60 ]]; }
      gh() {
        if [[ $* == "api repos/owner/scout/commits/main --jq .sha" ]]; then echo "$REMOTE"; return; fi
        echo "dispatch $*"
      }
    `;
    return spawnSync('/bin/bash',['-eu','-c',mocks+shell(recover)],{
      encoding:'utf8',env:{PATH:'/nonexistent',GITHUB_REPOSITORY:'owner/scout',GITHUB_STEP_SUMMARY:'/dev/null',
        REMOTE:'abc',RELEASE_SHA:'abc',SNAPSHOT_ID:'88-1-123456789',...overrides}
    });
  }
  const ok = run({});
  assert.equal(ok.status,0,ok.stderr);
  assert.equal(ok.stdout.trim(),'dispatch api --method POST repos/owner/scout/actions/workflows/publish.yml/dispatches -f ref=main -f inputs[replay_snapshot]=88-1-123456789');
  for (const overrides of [{SNAPSHOT_ID:'not-tracked'},{REMOTE:'def'},{RELEASE_SHA:''}]) {
    assert.doesNotMatch(run(overrides).stdout,/dispatch/);
  }
});
