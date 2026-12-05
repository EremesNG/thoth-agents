import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === 'leaf') {
  // Live long enough to exercise escalation; exit automatically if the test
  // or the intermediate launcher disappears.
  process.on('SIGTERM', () => {});
  process.on('disconnect', () => process.exit(0));
  process.send('ready');
} else {
  process.once('message', ({ value, argv }) => {
    const env = { ...process.env };
    delete env.PI_SUBAGENT_HOST;
    if (value) env.PI_SUBAGENT_HOST = value;
    const leaf = fork(
      fileURLToPath(import.meta.url),
      ['leaf', ...(argv ? [argv] : [])],
      {
        detached: true, // libuv calls setsid on POSIX.
        env,
        execArgv: [],
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      },
    );
    process.once('disconnect', () => leaf.kill('SIGKILL'));
    leaf.once('message', () => {
      if (process.connected) process.send({ pid: leaf.pid });
    });
    leaf.once('exit', (_, signal) => {
      if (process.connected)
        process.send({ signal }, () => process.disconnect());
    });
  });
}
