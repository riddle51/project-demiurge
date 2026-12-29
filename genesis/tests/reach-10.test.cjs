// Offline byte replay of the hand-authored Reach-10 experiment. See stage_a/FREEZE.md.
const test = require('node:test')
const {execFileSync} = require('node:child_process')
const path = require('node:path')

test('Reach-10 A1 reproduces the frozen draw, interventions and accounting', () => {
  execFileSync('python3', ['-B', '-E', '-s', 'checks.py'], {
    cwd: path.join(__dirname, '../experiments/reach-10/stage_a'),
    stdio: 'inherit',
  })
})
