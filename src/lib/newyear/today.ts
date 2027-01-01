/** What the scene says each day: the visitor's own date, and a goal to go with it. One line for each day it plays, 1 to 15 January. */

const GOALS = [
  'Day one. Write down the one goal that would change your business this year.',
  'Big goals start small. Choose one customer to win this week.',
  'Rest, then plan. A clear week beats a busy one.',
  'First Monday of the year. Start before you feel ready.',
  'One honest conversation today can become a customer tomorrow.',
  'A quiet lead may just be a busy one. Follow up today.',
  'One week in. Keep the promise you made on day one.',
  'Make it easier to buy from you today than it was yesterday.',
  'Look back at your week. Do more of what worked.',
  'Decide today what your first win on Monday will be.',
  'New week. Pick the one task that moves your goal, and do it first.',
  'Small steps count. Take one before lunch.',
  'Be the business that replies first.',
  'Two weeks in. Look how far you have come, then take the next step.',
  'Halfway through January. Set the goal you want to celebrate at the end of it.',
];
const TAGLINE = 'Everything your business needs, powered by AI Agents.';

export function today(now = new Date()): { date: string; line: string } {
  const inScene = now.getFullYear() === 2027 && now.getMonth() === 0;
  return {
    date: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    line: (inScene && GOALS[now.getDate() - 1]) || TAGLINE,
  };
}
