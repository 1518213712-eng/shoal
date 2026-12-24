export {look,waters,pool} from '../gen'
export {canRefract,glass} from '../../../app/src/glass'
export {reach,lane} from '../../../app/src/course'
export {atomsOf} from '../../../app/src/atoms'
export {type Hue} from '../../../shared/waters'
import deep from '../../../app/src/deep.ts?raw'
// 桌面模块在加载时会挂载整套应用，只取其中无副作用的常量。
export const light=deep.split('String.raw`')[1].split('`')[0].replaceAll('${MOST}','6')
