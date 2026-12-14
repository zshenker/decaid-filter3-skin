import { effect } from '@preact/signals';
import { render } from 'preact';
import { startDisplay } from './state/display';
import { rememberFilter3, start, workflow } from './state/store';
import { App } from './ui/App';
import './ui/theme.css';

effect(() => rememberFilter3(workflow.value));
void start();
startDisplay();

render(<App />, document.getElementById('app')!);
