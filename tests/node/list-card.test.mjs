// Jednovětný popis na kartě titulu
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../../public/list-card.js', import.meta.url), 'utf8'), context);
const first = (text) => vm.runInContext('listFirstSentence', context)(text);

test('card shows the first sentence of the description', () => {
  assert.equal(first('Doozie miluje psy a při hrách zapojuje svou fantazii. Druhá věta.'), 'Doozie miluje psy a při hrách zapojuje svou fantazii.');
  assert.equal(first('Kdo zabil malou královnu krásy z Colorada? Vyšetřování trvá roky.'), 'Kdo zabil malou královnu krásy z Colorada?');
  assert.equal(first('V římském muzeu se najde mrtvola. Tamní znalec umění pomáhá policii.'), 'V římském muzeu se najde mrtvola.');
  assert.equal(first('Jedna věta bez tečky'), 'Jedna věta bez tečky');
});

test('abbreviations, initials and ordinals do not end a sentence, a short shout is joined', () => {
  assert.equal(first('Příběh slavného chirurga, kterého zná celé město jako Dr. Nováka z nemocnice. Další.'), 'Příběh slavného chirurga, kterého zná celé město jako Dr. Nováka z nemocnice.');
  assert.equal(first('Životopisný snímek o spisovateli jménem J. R. R. Tolkien a jeho mládí. Další.'), 'Životopisný snímek o spisovateli jménem J. R. R. Tolkien a jeho mládí.');
  assert.equal(first('Skupina přátel se vydává na cestu, která začíná 5. Května v Praze. Další.'), 'Skupina přátel se vydává na cestu, která začíná 5. Května v Praze.');
  assert.equal(first('Příběh se odehrává v roce 1984. Do města přijíždí cizinec.'), 'Příběh se odehrává v roce 1984.');
  assert.equal(first('Dva lidé se potkají, zamilují se a vezmou se. Pak přijde krize.'), 'Dva lidé se potkají, zamilují se a vezmou se.');
  assert.equal(first('Dvojice agentů pátrá po zmizelé dívce v USA. Čas se krátí.'), 'Dvojice agentů pátrá po zmizelé dívce v USA.');
  assert.equal(first('Pozor! Do města se vrací nebezpečný zločinec. Další.'), 'Pozor! Do města se vrací nebezpečný zločinec.');
});

test('a missing description leaves the line out', () => {
  assert.equal(first(null), '');
  assert.equal(first('Popis není k dispozici.'), '');
});
