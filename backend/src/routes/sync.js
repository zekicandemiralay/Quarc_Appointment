const express = require('express');
const { pull, push } = require('../sync/engine');
const { fanout } = require('../lib/fanout');

const router = express.Router();

router.get('/pull', (req, res) => {
  const since = Math.max(0, parseInt(req.query.since, 10) || 0);
  res.json(pull(req.user, since));
});

router.post('/push', (req, res) => {
  const { results, effects } = push(req.user, req.body?.mutations);
  fanout(effects);
  res.json({ results });
});

module.exports = router;
