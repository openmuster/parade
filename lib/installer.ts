import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export const workerPath=()=>join(process.env.PARADE_ROOT||process.cwd(),'node_modules','@openmuster','muster','dist','worker.mjs')

export function installer(address:string,code:string,programPath=workerPath()){
  const url=new URL(address)
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Use your private HTTPS address.')
  const setup=Buffer.from(JSON.stringify({url:url.origin,code})).toString('base64')
  const program=readFileSync(programPath).toString('base64')
  return `#!/bin/sh
set -eu
umask 077
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v git >/dev/null || { echo "Install Git first."; exit 1; }
node -e 'if(parseInt(process.versions.node)<22)process.exit(1)'
mkdir -p "$HOME/.muster-worker"
cd "$HOME/.muster-worker"
node -e 'require("fs").writeFileSync("worker.mjs",Buffer.from("${program}","base64"))'
if [ -n "${code ? 'pair' : ''}" ]; then
  if [ -f device.json ]; then
    echo "This user is already paired. Use a separate worker account or the worker update."
    exit 1
  fi
  export MUSTER_PAIR="$(node -e 'process.stdout.write(Buffer.from("${setup}","base64"))')"
  node --input-type=module -e 'const p=JSON.parse(process.env.MUSTER_PAIR);const {coordinator}=await import("./worker.mjs");const r=await fetch(coordinator(p.url),{method:"POST",redirect:"error",headers:{"content-type":"application/json"},body:JSON.stringify({action:"pair",code:p.code})});if(!r.ok)throw Error("Pairing failed. Check your code and HTTPS connection.");const {token}=await r.json();(await import("node:fs")).writeFileSync("device.json",JSON.stringify({url:p.url,token}),{flag:"w",mode:384})'
  unset MUSTER_PAIR
elif [ ! -f device.json ]; then
  echo "Pair this machine before updating."
  exit 1
fi
if [ "$(uname)" = Darwin ]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  plist="$HOME/Library/LaunchAgents/dev.muster.worker.plist"
  cat > "$plist" <<PLIST
<plist version="1.0"><dict><key>Label</key><string>dev.muster.worker</string><key>ProgramArguments</key><array><string>$(command -v node)</string><string>$HOME/.muster-worker/worker.mjs</string></array><key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict><key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict></dict></plist>
PLIST
  launchctl bootout "gui/$(id -u)/dev.muster.worker" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
else
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/muster-worker.service" <<UNIT
[Unit]
Description=Muster worker
[Service]
Environment="PATH=$PATH"
ExecStart="$(command -v node)" "%h/.muster-worker/worker.mjs"
Restart=on-failure
RestartSec=15
[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now muster-worker
  systemctl --user restart muster-worker
fi
`
}

export function archive(script:string){
  const dir=mkdtempSync(join(tmpdir(),'muster-installer-'))
  try{
    const name='Install Muster Worker.command'
    writeFileSync(join(dir,name),script,{mode:0o700})
    return execFileSync('/usr/bin/tar',['-czf','-','-C',dir,name],{env:{...process.env,COPYFILE_DISABLE:'1'}}).toString('base64')
  }finally{rmSync(dir,{recursive:true,force:true})}
}
