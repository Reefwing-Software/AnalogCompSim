// The six reflex circuits of the Primal Layers reflex shield.
import busText from './reflex/reflex_bus.txt?raw';
import classificationText from './reflex/reflex_classification.txt?raw';
import bridgeText from './reflex/h_bridge_driver.txt?raw';
import arbitrationText from './reflex/motor_arbitration.txt?raw';
import monostableText from './reflex/reflex_monostable.txt?raw';
import pwmText from './reflex/pwm_generator.txt?raw';
import { openFalstad } from './falstad';
import { type Project, emptyProject } from './project';
import { type Part, netsOf } from './schematic';
import { compactShield, reflexShield } from './shield';

/** Each probe is a label, or a point of the drawing where a net has no label. */
function reflex(name: string, text: string, probes: (string | [number, number])[]): Project {
  const project = openFalstad(text, name), nets = netsOf(project.schematic!);
  return { ...project, probes: probes.map((p) => (typeof p === 'string' ? p : nets.at(p)!)) };
}

const SHEETS = { monostable: monostableText, classification: classificationText, bus: busText, arbitration: arbitrationText, bridge: bridgeText, pwm: pwmText };
const shield = (name: string, parts: Part[]): Project => ({ ...emptyProject(), name, probes: ['AVOID_L_REQ', 'EN_L', 'DIR_L', 'DIR_R'], schematic: { parts } });

/** In the order a signal passes through them. */
export const REFLEXES: Record<string, Project> = {
  'Reflex monostable': reflex('Reflex monostable', monostableText, [[176, 208], [352, 240], [512, 176]]),
  'Reflex classification': reflex('Reflex classification', classificationText, ['APPROACH', 'AVOID', 'FREEZE', 'ID_LEFT']),
  'Reflex bus': reflex('Reflex bus', busText, ['FREEZE_REQ', 'AVOID_L_REQ', 'AVOID_R_REQ', 'APP_L_REQ']),
  'Motor arbitration': reflex('Motor arbitration', arbitrationText, ['DIR_L_avoid', 'DIR_R_avoid', 'AVOID_ANY', 'MOVE_ANY']),
  'PWM generator': reflex('PWM generator', pwmText, [[160, 256], [384, 208], [528, 192]]),
  'H-bridge driver': reflex('H-bridge driver', bridgeText, ['PWM', 'ENABLE', 'DIR_L']),
  'Reflex shield': shield('Reflex shield', reflexShield(SHEETS)),
  'Compact reflex shield': shield('Compact reflex shield', compactShield(SHEETS)),
  'Reflex shield with motor drivers': shield('Reflex shield with motor drivers', compactShield(SHEETS, true)),
};
/** Circuits that take seconds to show what they do. */
export const SLOW = new Set(Object.values(REFLEXES).filter((p) => p.name.includes('shield')));
