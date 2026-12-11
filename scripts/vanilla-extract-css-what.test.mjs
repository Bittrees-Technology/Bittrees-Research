import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transformCss} from '@vanilla-extract/css/transformCss';

test('vanilla-extract compiles normal scoped selectors with the patched parser and retains scope validation',()=>{
  const compile=rule=>transformCss({localClassNames:['brFixture'],composedClassLists:[],
    cssObjs:[{type:'local',selector:'brFixture',rule}]}).join('\n');
  const css=compile({color:'black',selectors:{
    '&:hover':{color:'blue'},
    '&[data-state="open"]':{color:'green'},
    '&:not(:disabled)':{opacity:1},
  }});
  for(const selector of ['.brFixture:hover','.brFixture[data-state="open"]','.brFixture:not(:disabled)'])assert.ok(css.includes(selector),selector);
  assert.ok(css.includes('color: green;'));
  assert.throws(()=>compile({selectors:{'& > span':{color:'red'}}}),/Invalid selector|must target/i);
});
