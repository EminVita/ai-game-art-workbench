import {GLTFAnimationPlugin} from 'threepipe';

// Use the editor's registered actions, including their original skeleton and morph bindings.
// Scene timelines still use the upstream plugin; this controller is for model previews.
export class ModelPreviewAnimation extends GLTFAnimationPlugin {
    constructor() {
        super();
        this.syncMaxDuration = false;
        this.autoplayOnLoad = false;
        this.activeActionWeight = null;
        this.inactiveActionWeight = null;
        this.primary = null;
        this.overlay = null;
        this.pending = false;
        this.uiConfig.label = '单独播放';
        this.uiConfig.children = [() => this.controls()];
        this.addEventListener('addAnimation', () => this.scheduleSelection());
        this.addEventListener('removeAnimation', () => this.scheduleSelection());
    }

    available() {
        return this.animations.flatMap(group => group.actions);
    }

    scheduleSelection() {
        if (this.pending) return;
        this.pending = true;
        queueMicrotask(() => {
            this.pending = false;
            const actions = this.available();
            if (!actions.includes(this.primary)) {
                this.select(actions.find(a => a.getClip().name === 'Idle') || actions[0]);
            } else if (this.overlay && !actions.includes(this.overlay)) {
                this.setOverlay(null);
            }
            this.uiConfig.uiRefresh?.(true, 'postFrame');
        });
    }

    select(action) {
        this.stopAnimation(true);
        this.primary = action || null;
        this.overlay = null;
        if (action) void this.playAnimation();
        this.dispatchEvent({type:'previewChange'});
        this.uiConfig.uiRefresh?.(true, 'postFrame');
    }

    playAnimation(resetOnEnd = false) {
        const actions = [this.primary, this.overlay].filter(Boolean);
        if (!actions.length) return Promise.resolve();
        actions.forEach(a => a.setEffectiveWeight(1));
        return super.playAnimation(resetOnEnd, actions);
    }

    emotions() {
        if (!['Idle', 'Walk'].includes(this.primary?.getClip().name)) return [];
        const group = this.animations.find(g => g.actions.includes(this.primary));
        return group?.actions.filter(a => ['Cry', 'Angry'].includes(a.getClip().name)) || [];
    }

    setOverlay(action) {
        this.overlay?.stop();
        this.overlay = action;
        if (action) action.reset().setLoop(this.primary.loop, this.primary.repetitions).setEffectiveWeight(1).play();
        this.primary?.getMixer().update(0);
        this._viewer?.setDirty();
        this.uiConfig.uiRefresh?.(true, 'postFrame');
    }

    pauseAnimation() {
        super.pauseAnimation();
        this.dispatchEvent({type:'previewChange'});
    }

    resumeAnimation() {
        super.resumeAnimation();
        this.dispatchEvent({type:'previewChange'});
    }

    controls() {
        const actions = this.available();
        if (!actions.length) return [{type:'monitor',label:'剪辑',getValue:()=>'当前模型无动画'}];
        const controls = actions.map(action => ({
            type:'checkbox', label:action.getClip().name,
            getValue:() => this.primary === action,
            setValue:() => this.select(action),
        }));
        const emotions = this.emotions();
        if (emotions.length) controls.push({
            type:'dropdown', label:'叠加表情',
            children:[{label:'无',value:''}, ...emotions.map(a=>({label:a.getClip().name,value:a.getClip().uuid}))],
            getValue:() => this.overlay?.getClip().uuid || '',
            setValue:value => this.setOverlay(emotions.find(a=>a.getClip().uuid === value) || null),
        });
        controls.push({
            type:'button',label:() => this.animationState === 'playing' ? '暂停' : '继续播放',
            onClick:() => {
                if (this.animationState === 'paused') this.resumeAnimation();
                else if (this.animationState === 'playing') this.pauseAnimation();
                else void this.playAnimation();
            },
        });
        return controls;
    }
}
