import { effect } from '@preact/signals';
import { render } from 'preact';
import { startBcSync } from './state/bcsync';
import { startDisplay } from './state/display';
import { rememberFilter3, start, workflow } from './state/store';
import { App } from './ui/App';
import './ui/theme.css';

effect(() => rememberFilter3(workflow.value));
void start();
startDisplay();
startBcSync();

render(<App />, document.getElementById('app')!);
