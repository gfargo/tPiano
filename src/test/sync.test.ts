import test from 'ava'
import { syncStatus } from '../sync.js'
import { FakeLink } from './helpers.js'

test('the status says who leads and who else is playing', (t) => {
  t.is(
    syncStatus(new FakeLink('leader', {}, ['tpiano'])),
    'Sync: leading, no other apps yet'
  )
  t.is(
    syncStatus(new FakeLink('leader', {}, ['tpiano', 'tdrums', 'tband'])),
    'Sync: leading (tdrums, tband)'
  )
  t.is(
    syncStatus(new FakeLink('follower', {}, ['tdrums', 'tpiano'])),
    'Sync: following tdrums'
  )
})
