import media from './media/films/index.mjs';
import { hands, step } from './media/films/hands.mjs';
import runs from './media/runs/index.mjs?v=2';
import { filmPlayer } from './library.mjs?v=films4';
import { taskTabs } from './students.mjs?v=films2';
import { timestamp } from './timeline.mjs?v=parts3';

const win = document.defaultView;
const section = document.querySelector('#films');
const figure = section.querySelector('figure');
const video = figure.querySelector('video');
const direct = figure.querySelector('[data-original]');
const description = figure.querySelector('[data-description]').textContent;
const twin = figure.querySelector('#twin');
const toggleTwin = figure.querySelector('[aria-controls="twin"]');
const choices = section.querySelector('#film-episodes');
// Keep the six finished studio renders in their original order, without the replay library.
const assembly = ['r3','r1','a229','a51','a25','assembly'].map(name =>
  runs.a280.find(clip => clip.src === `media/runs/${name}.mp4`));
// These independent teacher films have their own frame clocks, separate from the student 3D track.
const teacherFilms = (labels, takes, policy='Teacher policy') => takes.map(([name,title,frames,starts]) => ({
  title, description:`${policy} · ${title}`, resolution:'4K', duration:frames/media.fps,
  src:`media/films/${name}.mp4`, poster:`media/films/${name}.webp`,
  stages:labels.map((label,i) => ({label, time:starts[i]/media.fps})),
}));
// Films of the finished policy first, then those from earlier in its training.
const withFinal = (labels, final, earlier) => [...teacherFilms(labels, final), ...teacherFilms(labels, earlier, 'Teacher policy in training')];
const hammerStages = ['Reaching for the handle','Lifting the hammer','Aligning with the tray','Inserting','Holding in place'];
const fastHammer = teacherFilms(hammerStages, [
  ['hammerFast03', 'Right-to-left transfer', 138, [0,24,33,43,75]],
  ['hammerFast04', 'Wide reach from the left', 134, [0,26,37,59,74]],
  ['hammerFast05', 'Angled tray on the right', 117, [0,27,39,42,55]],
  ['hammerFast07', 'Turning above the tray', 211, [0,29,40,83,150]],
  ['hammerFast08', 'Short transfer from the left', 110, [0,24,32,38,50]],
], 'Teacher policy in training · Arm speed 1.0');
const hammerTeachers = teacherFilms(hammerStages, [
  ['hammerLeft', 'Pickup from the left', 363, [0,71,130,222,240]],
  ['hammerCrosswise', 'Crosswise tray', 241, [0,108,136,149,160]],
  ['hammerDiagonal', 'Diagonal approach', 310, [0,124,163,172,180]],
]).concat(fastHammer);
// Recorded while these teachers were still training, so the captions say so.
const standalone = {
  tablecycle: teacherFilms(['First leg on','Second leg on','Third leg on','Fourth leg on','Flipping over','Flipping back','First leg off','Second leg off','Third leg off','Fourth leg off'], [
    ['tableCycle', 'Table assembly and disassembly by one policy', 1278, [0,159,290,424,592,652,728,845,1022,1157]],
  ], 'Teacher policy in training · Update 400'),
  mug: teacherFilms(['Reaching for the mug','Lifting the mug','Moving to the peg','Threading the handle','Letting go'], [
    ['mugInverted', 'Mug starts upside down', 160, [0,37,47,58,72]],
    ['mugTurnedHandle', 'Upside down, handle turned', 131, [0,30,38,55,69]],
    ['mugFront', 'Mug on its side, in front of the holder', 162, [0,35,43,71,87]],
    ['mugSide', 'Mug on its side, away from the holder', 206, [0,35,47,61,71]],
    ['mugNearHolder', 'Mug on its side, right of the holder', 132, [0,24,35,55,71]],
  ], 'Teacher policy in training'),
  cookie: teacherFilms(['Reaching for the spatula','Lifting the spatula','Moving to the cookie','Sliding under the cookie','Carrying to the plate','Letting go'], [
    ['cookieCentred', 'Cookie slid onto the middle of the plate', 120, [0,39,48,56,64,85]],
    ['cookieOffCentre', 'Cookie slid onto the side of the plate', 122, [0,38,46,52,61,85]],
    ['cookieToss', 'Cookie tossed onto the plate', 120, [0,32,46,56,67,83]],
    ['cookieDrop', 'Cookie served, then the spatula dropped', 101, [0,21,25,37,47,63]],
  ], 'Teacher policy in training'),
  toast: withFinal(['Reaching for the bread','Lifting the slice','Turning it over the toaster','Lowering into the slot','Pressing the lever','Moving away'], [
    ['toastFinalLeft', 'Plate on the left, hand relaxed at the end', 142, [0,40,51,67,78,92]],
    ['toastFinalRight', 'Plate on the right, hand relaxed at the end', 146, [0,31,46,68,78,96]],
  ], [
    ['toastLeft', 'Plate on the left', 105, [0,31,42,50,59,73]],
    ['toastRight', 'Plate on the right', 110, [0,23,33,50,60,75]],
    ['toastNear', 'Plate close to the toaster', 102, [0,28,37,47,56,69]],
  ]),
  plate: teacherFilms(['Reaching for the plate','Tipping up the edge','Moving to the rack','Lowering into the slots','Letting go'], [
    ['plateRight', 'Plate flat on the right', 211, [0,32,50,119,132]],
    ['plateLeft', 'Plate flat on the left', 150, [0,41,56,79,88]],
    ['plateLeaning', 'Plate leaning on the rack', 118, [0,21,32,45,57]],
  ], 'Teacher policy in training'),
  dishes: withFinal(['Racking the first plate','Racking the second plate','Racking the third plate','Racking the mug','Racking the bowl','Moving away'], [
    ['dishesFinalOne', 'Three plates, a mug and a bowl put away', 433, [0,59,121,190,266,356]],
    ['dishesFinalTwo', 'Another starting layout, all five put away', 459, [0,104,161,234,328,383]],
  ], [
    ['dishesMugDown', 'Three plates, a mug and a bowl put away; the mug starts on its side', 506, [0,48,105,162,288,378]],
    ['dishesMugUp', 'Another starting layout, with the mug upright', 389, [0,48,108,162,264,327]],
  ]),
  pour: teacherFilms(['Reaching for the jug','Lifting the jug','Pouring','Setting the jug down','Letting go'], [
    ['pourFront', 'Jug beside the bowl', 125, [0,22,34,69,88]],
    ['pourBack', 'Jug farther back', 137, [0,36,46,79,95]],
  ], 'Teacher policy in training'),
  pourmix: teacherFilms(['Reaching for the jug','Lifting the jug','Pouring','Setting the jug down','Picking up the spatula','Mixing','Laying the spatula down','Moving away'], [
    ['pourMixFront', 'Twelve balls poured, then mixed with a spatula', 385, [0,31,38,71,85,136,183,201]],
    ['pourMixAbove', 'The same episode, from above', 385, [0,31,38,71,85,136,183,201]],
    ['pourMixSecondFront', 'Another starting layout', 465, [0,39,44,79,95,147,193,213]],
    ['pourMixSecondAbove', 'The second episode, from above', 465, [0,39,44,79,95,147,193,213]],
  ], 'Teacher policy in training'),
  book: withFinal(['Reaching for the book','Picking up the top book','Turning it upright','Fitting it between the books','Pushing it in','Moving away'], [
    ['bookFinal', 'A leaning neighbour pushed upright, hand relaxed at the end', 141, [0,28,42,58,70,86]],
  ], [
    ['bookNear', 'Books near the robot', 159, [0,24,47,69,82,95]],
    ['bookFar', 'Books near the bookcase', 160, [0,27,48,68,83,95]],
  ]),
  // The first two films show the finished policy; the other two are from earlier in its training.
  shelve: teacherFilms(['Shelving the green book','Shelving the yellow book','Shelving the purple book','Shelving the red book','Moving away'], [
    ['shelveFinalFront', 'Four scattered books in 14 seconds, front view', 432, [0,109,173,270,350]],
    ['shelveFinalSide', 'Four scattered books in 14 seconds, side view', 432, [0,109,173,270,350]],
  ], 'Teacher policy, fully trained · Update 3997').concat(teacherFilms(['Shelving the green book','Shelving the purple book','Shelving the red book','Shelving the yellow book','Moving away'], [
    ['shelveFront', 'Four scattered books shelved, front view', 644, [0,216,319,419,564]],
    ['shelveSide', 'Same episode, side view', 644, [0,216,319,419,564]],
  ], 'Teacher policy in training · Update 966')),
  drawer: teacherFilms(['Reaching for the handle','Opening the drawer','Reaching for the box','Picking up the box','Dropping it in','Closing the drawer','Moving away'], [
    ['drawerBox', 'Box dropped in, drawer pushed shut', 97, [0,11,21,34,43,52,64]],
  ], 'Teacher policy in training'),
  battery: teacherFilms(['Reaching for the battery','Lifting the battery','Moving to the holder','Pressing against the spring','Letting go'], [
    ['batteryDiagonal', 'Stiff spring, holder turned diagonally', 172, [0,33,39,72,102]],
    ['batteryDiagonalClose', 'The same episode, close up', 172, [0,33,39,72,102]],
    ['batteryEndOn', 'Stiff spring, spring end facing the camera', 176, [0,36,39,79,107]],
    ['batteryEndOnClose', 'The second episode, close up', 176, [0,36,39,79,107]],
    ['batterySideOn', 'Stiff spring, holder side-on', 176, [0,40,44,81,112]],
    ['batterySideOnClose', 'The third episode, close up', 176, [0,40,44,81,112]],
  ], 'Teacher policy, fully trained'),
  sweep: withFinal(['Reaching for the brush','Lifting the brush','Moving behind the crumbs','Sweeping into the pan','Putting the brush down','Moving away'], [
    ['sweepFinal', 'All six crumbs in two strokes, thumb toward the bristles', 193, [0,41,64,86,145,153]],
  ], [
    ['sweepGripLeft', 'Natural grip, handle pointing left', 221, [0,38,44,70,128,139]],
    ['sweepGripBack', 'Natural grip, handle toward the robot', 189, [0,31,33,48,104,114]],
    ['sweepGripRight', 'Natural grip, handle pointing right', 205, [0,67,73,99,146,155]],
    ['sweepTwo', 'All six crumbs in two strokes', 161, [0,30,33,50,112,131]],
    ['sweepLeft', 'Brush farther left, two strokes', 163, [0,47,50,66,115,134]],
    ['sweepOne', 'Brush near the robot, one stroke', 163, [0,64,70,82,108,118]],
  ]),
  gearbox: [
    ...teacherFilms(['Placing the red gear','Placing the yellow gear','Placing the blue gear','Fitting the crank','Turning the crank','Moving away'], [
      ['gearboxFinalOne', 'Three gears and a crank, one full turn', 319, [0,87,137,209,235,280]],
      ['gearboxFinalTwo', 'A second run', 299, [0,88,137,193,223,258]],
      ['gearboxFinalThree', 'A third run', 298, [0,63,125,171,223,260]],
    ]),
    ...teacherFilms(['Placing the red gear','Placing the yellow gear','Placing the blue gear','Fitting the crank','Turning the crank','Moving away'], [
      ['gearboxClean', 'Three gears and a crank, one full turn', 322, [0,61,116,164,224,251]],
    ], 'Teacher policy in training · Update 794'),
  ],
  wheel: [
    ...teacherFilms(['Mounting the wheel','Starting the first nut','Starting the second nut','Starting the third nut','Tightening the first nut','Tightening the second nut','Tightening the third nut','Laying the wrench down','Moving away'], [
      ['wheelThree', 'Three nuts; hub 1.7 times its real weight', 646, [0,65,119,180,277,386,478,561,609]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Mounting the wheel','Starting the first nut','Starting the second nut','Tightening the first nut','Tightening the second nut','Laying the wrench down','Moving away'], [
      ['wheelTwo', 'Two nuts; hub 1.6 times its real weight', 480, [0,62,122,185,311,398,437]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Mounting the wheel','Starting the nut','Tightening the nut','Laying the wrench down','Moving away'], [
      ['wheelOne', 'One nut; hub at its real weight', 328, [0,55,121,224,291]],
    ], 'Teacher policy in training'),
  ],
  sorter: [
    ...teacherFilms(['Sorting the green star','Sorting the red circle','Sorting the yellow triangle','Sorting the blue square','Moving away'], [
      ['sorterBothSides', 'Shapes on both sides of the box', 278, [0,55,103,162,238]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Sorting the blue square','Sorting the yellow triangle','Sorting the green star','Sorting the red circle','Moving away'], [
      ['sorterOneSide', 'All four shapes on one side', 282, [0,48,109,187,243]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Sorting the green star','Sorting the red circle','Sorting the blue square','Sorting the yellow triangle','Moving away'], [
      ['sorterBehind', 'Green star starts behind the box', 476, [0,109,179,260,339]],
    ], 'Teacher policy in training'),
  ],
  hanoi: teacherFilms(['Moves 1 to 3','Move 4: the large disc','Moves 5 to 7','Letting go of the last disc'], [
    ['hanoiLetGo', 'All seven moves from the start, up to letting go of the last disc', 345, [0,154,203,330]],
  ], 'Teacher policy in training'),
  puzzle: teacherFilms(['Sliding tile 1 up','Sliding tile 2 right','Sliding tile 4 down','Sliding tile 1 left','Sliding tile 2 up','Sliding tile 5 up','Sliding tile 8 left','Moving away'], [
    ['puzzleFront', 'Solved in seven moves, the fewest possible', 157, [0,31,44,57,69,82,97,110]],
    ['puzzleClose', 'The same episode, close up', 157, [0,31,44,57,69,82,97,110]],
  ], 'Teacher policy in training'),
  usb: teacherFilms(['Reaching for the USB stick','Picking it up','Lining it up with the port','Pushing it in','Moving away'], [
    ['usbFront', 'USB stick plugged into a hub', 132, [0,37,52,63,78]],
    ['usbClose', 'The same episode, close up', 132, [0,37,52,63,78]],
  ], 'Teacher policy in training'),
  powerstrip: withFinal(['Plugging in the charger','Plugging in the flat plug','Plugging in the round plug','Moving away'], [
    ['powerStripFinalFront', 'Three plugs into a loose power strip', 298, [0,111,188,264]],
    ['powerStripFinalClose', 'The same episode, close up', 298, [0,111,188,264]],
  ], [
    ['powerStripFront', 'An earlier version of the policy', 384, [0,114,222,339]],
    ['powerStripClose', 'The earlier version, close up', 384, [0,114,222,339]],
  ]),
  ethernet: teacherFilms(['Reaching for the plug','Lifting and turning it','Lining it up with the port','Pushing it in','Moving away'], [
    ['ethernetWide', 'Ethernet cable plugged into a switch until it latches', 148, [0,60,86,95,105]],
    ['ethernetClose', 'The same episode, close up', 148, [0,60,86,95,105]],
  ]),
  centrifuge: teacherFilms(['Taking the first tube','Seating it in the rotor','Taking the second tube','Seating the second tube','Shutting the lid','Pressing start','Moving away'], [
    ['centrifugeFront', 'Two tubes loaded, lid shut, rotor started', 259, [0,33,58,80,110,148,159]],
    ['centrifugeClose', 'The same episode, close up', 259, [0,33,58,80,110,148,159]],
    ['centrifugeSecond', 'Another start', 252, [0,35,59,78,100,135,143]],
  ]),
  spintop: teacherFilms(['Reaching for the stem','Lifting the top','Standing it on its tip','Spinning it','Letting go','Spinning by itself'], [
    ['spinTopMetalFront', 'Picked up, spun with the fingers, left spinning', 218, [0,36,52,62,66,95]],
    ['spinTopMetalClose', 'The same episode, close up', 218, [0,36,52,62,66,95]],
    ['spinTopWoodFront', 'The same episode with a painted wooden top', 218, [0,36,52,62,66,95]],
    ['spinTopWoodClose', 'The painted top, close up', 218, [0,36,52,62,66,95]],
  ]),
  letters: [
    ...teacherFilms(['Spelling MERRY','Spelling CHRISTMAS','Moving away'], [
      ['lettersOrder', 'Spelling MERRY CHRISTMAS in reading order', 1007, [0,336,971]],
      ['lettersOrderClose', 'The same episode, close up', 1007, [0,336,971]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Spelling CHRISTMAS','Spelling MERRY','Moving away'], [
      ['lettersChristmas', 'Spelling MERRY CHRISTMAS, last letter first', 1226, [0,725,1153]],
    ]),
    ...teacherFilms(['Placing the D','Placing the E','Placing the X','Moving away'], [
      ['lettersDex', 'Spelling DEX', 269, [0,66,145,218]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Taking out the 6','Placing the 7','Moving away'], [
      ['lettersYear', 'Turning 2026 into 2027', 330, [0,176,272]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Placing the T','Placing the second O','Placing the B','Placing the first O','Placing the R','Moving away'], [
      ['lettersRobot', 'Spelling ROBOT, a word not used in training', 428, [0,80,147,245,318,388]],
    ], 'Teacher policy in training'),
    ...teacherFilms(['Placing the P','Placing the R','Placing the A','Placing the H','Moving away'], [
      ['lettersHarp', 'Spelling HARP, also not used in training', 407, [0,113,185,313,367]],
    ], 'Teacher policy in training'),
  ],
  hangers: [
    ...teacherFilms(['Hanging the red hanger','Hanging the blue hanger','Hanging the yellow hanger','Hanging the green hanger','Moving away'], [
      ['hangersFinalOne', 'Four scattered hangers onto the rail', 375, [0,80,162,237,315]],
      ['hangersFinalOneClose', 'The same episode, from the side', 375, [0,80,162,237,315]],
      ['hangersFinalTwo', 'Another scattered start', 398, [0,110,176,253,333]],
      ['hangersFinalTwoClose', 'The second episode, from the side', 398, [0,110,176,253,333]],
    ]),
    ...teacherFilms(['Hanging the red hanger','Hanging the blue hanger','Hanging the yellow hanger','Hanging the green hanger','Moving away'], [
      ['hangersScatteredOne', 'Four scattered hangers onto the rail', 314, [0,45,106,196,253]],
      ['hangersScatteredTwo', 'Another scattered start', 313, [0,62,140,199,253]],
      ['hangersScatteredThree', 'A third scattered start, hangers overlapping', 401, [0,68,145,216,284]],
    ], 'Teacher policy in training · Update 400'),
    ...teacherFilms(['Hanging the red hanger','Hanging the blue hanger','Hanging the yellow hanger','Hanging the green hanger','Moving away'], [
      ['hangersOne', 'Four hangers from the table onto the rail', 317, [0,79,132,196,257]],
      ['hangersOneClose', 'The same episode, close up', 317, [0,79,132,196,257]],
      ['hangersTwo', 'A second run', 399, [0,84,140,205,266]],
      ['hangersTwoClose', 'The second run, close up', 399, [0,84,140,205,266]],
      ['hangersThree', 'A third run', 315, [0,75,129,193,252]],
      ['hangersThreeClose', 'The third run, close up', 315, [0,75,129,193,252]],
    ], 'Teacher policy in training · Update 600'),
  ],
  coffee: teacherFilms(['Reaching for the cup','Placing the cup','Opening the lever','Fetching the pod','Loading the pod','Closing the lever','Pressing the button','Moving away'], [
    ['coffeeRight', 'Cup placed, pod loaded, button pressed', 201, [0,35,58,76,116,140,150,157]],
    ['coffeeSplit', 'Cup on the left, pod on the right', 212, [0,42,67,85,123,146,156,166]],
    ['coffeeLeft', 'Cup on the right, pod on the left', 214, [0,37,80,97,135,157,169,174]],
  ]),
  microwave: withFinal(['Opening the door','Picking up the bowl','Carrying it over','Placing it on the turntable','Shutting the door','Pressing start','Moving away'], [
    ['microwaveFinalFar', 'Bowl farthest from the microwave', 206, [0,48,80,108,118,150,156]],
    ['microwaveFinalMiddle', 'Bowl a little nearer', 177, [0,43,66,94,100,130,136]],
    ['microwaveFinalNear', 'Bowl nearest the microwave', 170, [0,40,61,85,92,123,129]],
  ], [
    ['microwaveLeft', 'Bowl on the left', 236, [0,38,74,90,118,172,179]],
    ['microwaveClose', 'Bowl close to the robot', 220, [0,32,60,80,110,160,166]],
    ['microwaveNear', 'Bowl nearer the microwave', 231, [0,34,68,83,114,170,175]],
  ]),
  pancake: teacherFilms(['Reaching for the pan','Lifting the pan','Tossing and catching','Moving to the plate','Tipping it onto the plate','Setting the pan down'], [
    ['pancakeFlip', 'Pancake tossed, caught and served; not yet letting go of the pan', 171, [0,29,37,52,71,96]],
  ], 'Teacher policy in training'),
  domino: teacherFilms(['Standing up three dominoes','Tipping the first one','The run falls','Moving away'], [
    ['dominoWide', 'Three gaps filled, then the whole run falls', 525, [0,435,446,468]],
    ['dominoClose', 'The same episode, close up', 525, [0,435,446,468]],
  ], 'Teacher policy in training'),
  marble: teacherFilms(['First ramp','Second ramp','Third ramp','Dropping the marble','Rolling to the bell'], [
    ['marbleWide', 'Three ramps hung on a board, then the marble rolls to the bell', 426, [0,87,161,239,308]],
    ['marbleClose', 'The same episode, from another angle', 426, [0,87,161,239,308]],
  ]),
  xylophone: teacherFilms(['Picking up the mallet','Playing Jingle Bells','Putting the mallet back'], [
    ['jingleWide', 'Jingle Bells, all 26 notes right', 820, [0,82,760]],
    ['jingleClose', 'The same episode, close up', 820, [0,82,760]],
  ], 'Teacher policy in training'),
  robothand: teacherFilms(['Little finger','Ring finger','Middle finger','Index finger','Thumb','Moving away'], [
    ['robotHandWide', 'Five fingers plugged into a palm', 309, [0,77,129,171,209,257]],
    ['robotHandClose', 'The same episode, close up', 309, [0,77,129,171,209,257]],
  ]),
  cubeinhand: teacherFilms(['Picking it up, first turn','Second turn','Third turn','Fourth turn','Fifth turn','Sixth turn','Putting it down'], [
    ['cubeInHandWide', 'Six turns in the air', 194, [0,47,68,87,106,131,147]],
    ['cubeInHandClose', 'The same episode, close up', 194, [0,47,68,87,106,131,147]],
  ]),
  bulb: teacherFilms(['Picking up the bulb','Moving to the socket','Starting the thread','Screwing it in','Letting go'], [
    ['bulbWide', 'A bulb screwed into a lamp', 214, [0,39,74,82,124]],
    ['bulbClose', 'The same episode, close up', 214, [0,39,74,82,124]],
  ], 'Teacher policy in training'),
  pages: teacherFilms(['Reaching for the book','First page','Second page','Third page','Moving away'], [
    ['pagesWide', 'Three pages, one at a time', 107, [0,21,40,61,74]],
    ['pagesClose', 'The same episode, close up', 107, [0,21,40,61,74]],
  ], 'Teacher policy in training'),
  pencil: teacherFilms(['Picking up the pencil','Lining it up','Pushing it in','Turning it','Pulling it out','Laying it down','Moving away'], [
    ['pencilWide', 'Five turns in the sharpener', 328, [0,62,77,84,255,264,276]],
    ['pencilClose', 'The same episode, close up', 328, [0,62,77,84,255,264,276]],
  ], 'Teacher policy in training'),
  snowman: teacherFilms(['Picking up the carrot','Carrying it','Inserting','Moving away'], [
    ['snowmanWalk', 'A carrot nose for a walking snowman', 129, [0,29,51,61]],
    ['snowmanWalkClose', 'The same episode, close up', 129, [0,29,51,61]],
    ['snowmanStand', 'A carrot nose for a standing snowman', 146, [0,36,64,73]],
    ['snowmanStandClose', 'The second episode, close up', 146, [0,36,64,73]],
  ]),
  pottery: teacherFilms(['Reaching for the clay','Shaping the pot','Moving away'], [
    ['potteryNeckWide', 'A vase with a narrow neck', 184, [0,9,149]],
    ['potteryNeckClose', 'The same episode, close up', 184, [0,9,149]],
    ['potteryWaistWide', 'A vase with a slim waist', 177, [0,8,140]],
    ['potteryWaistClose', 'The same episode, close up', 177, [0,8,140]],
    ['potteryCurveWide', 'A gently curved vase', 136, [0,9,100]],
    ['potteryCurveClose', 'The same episode, close up', 136, [0,9,100]],
  ]),
  piggy: teacherFilms(['First coin','Second coin','Third coin','Moving away'], [
    ['piggyWide', 'Three coins into a piggy bank', 276, [0,67,139,235]],
    ['piggyClose', 'The same episode, close up', 276, [0,67,139,235]],
  ], 'Teacher policy in training'),
  throw: teacherFilms(['Picking up the ball','Throwing it','Moving away'], [
    ['throwWide', 'A ball thrown into a cup', 150, [0,53,97]],
    ['throwClose', 'The same episode, from the side', 150, [0,53,97]],
  ], 'Teacher policy in training'),
  pegboard: teacherFilms(['Ratchet','Hammer','Spanner','Hatchet','Moving away'], [
    ['pegboardScatterWide', 'Four tools from the table onto a pegboard', 670, [0,231,376,516,616]],
    ['pegboardScatterClose', 'The same episode, close up', 670, [0,231,376,516,616]],
    ['pegboardWide', 'Four tools from a rack onto a pegboard', 274, [0,73,124,183,237]],
    ['pegboardClose', 'The second episode, close up', 274, [0,73,124,183,237]],
  ], 'Teacher policy in training'),
  solar: teacherFilms(['Earth','Mars','Jupiter','Saturn','Moving away'], [
    ['solarWide', 'Four planets placed in order from the sun', 277, [0,48,95,154,197]],
    ['solarClose', 'The same episode, close up', 277, [0,48,95,154,197]],
  ], 'Teacher policy in training'),
  lens: teacherFilms(['Picking up the lens','Fitting it','Moving away'], [
    ['lensWide', 'A lens turned until it locks onto a camera', 150, [0,28,47]],
    ['lensClose', 'The same episode, close up', 150, [0,28,47]],
  ], 'Teacher policy in training'),
  four: teacherFilms(['First disc','Second disc','Third disc','Four in a row'], [
    ['fourWide', 'Three discs dropped into named columns to finish a row of four', 207, [0,38,88,142]],
    ['fourClose', 'The same episode, close up', 207, [0,38,88,142]],
  ], 'Teacher policy in training'),
  burger: teacherFilms(['Bottom bun','Patty','Cheese','Tomato','Lettuce','Top bun','Moving away'], [
    ['burgerWide', 'A burger stacked on a plate, layer by layer', 333, [0,52,96,136,199,251,291]],
    ['burgerClose', 'The same episode, close up', 333, [0,52,96,136,199,251,291]],
  ], 'Teacher policy in training'),
  candles: teacherFilms(['Red','Yellow','Green','Blue','Pink','Moving away'], [
    ['candlesWide', 'Five candles stood in a birthday cake', 265, [0,45,88,137,174,221]],
    ['candlesClose', 'The same episode, close up', 265, [0,45,88,137,174,221]],
  ], 'Teacher policy in training'),
  dolls: teacherFilms(['Small doll','Medium top','Medium doll','Large top','Moving away'], [
    ['dollsWide', 'Three dolls closed one inside another', 178, [0,41,78,107,146]],
    ['dollsClose', 'The same episode, close up', 178, [0,41,78,107,146]],
  ], 'Teacher policy in training'),
  window: teacherFilms(['Taking the squeegee','Three strokes','Putting it back','Moving away'], [
    ['windowWide', 'A foam-covered window cleared in three strokes', 174, [0,39,99,131]],
    ['windowClose', 'The same episode, close up', 174, [0,39,99,131]],
  ]),
  water: teacherFilms(['Potting the plant','Taking the can','Watering','Setting it down'], [
    ['waterFinalWide', 'A plant set in a planter, then watered', 192, [0,47,66,136]],
    ['waterFinalClose', 'The same episode, close up', 192, [0,47,66,136]],
  ]),
  computer: teacherFilms(['First memory stick','Second memory stick','Graphics card','Power button','Lights on'], [
    ['computerWide', 'Memory and a graphics card fitted, then the power button', 229, [0,39,83,150,186]],
    ['computerClose', 'The same episode, close up', 229, [0,39,83,150,186]],
  ], 'Teacher policy in training'),
  car: teacherFilms(['Flap','Taking the connector','Plugging in','Moving away'], [
    ['carWide', 'A flap opened and a charging connector plugged into a car', 102, [0,10,36,64]],
    ['carClose', 'The same episode, close up', 102, [0,10,36,64]],
  ], 'Teacher policy in training'),
  chess: teacherFilms(['Pawn','Bishop','Queen','Clearing a pawn','Checkmate','Moving away'], [
    ['chessWide', 'The moves of a four-move checkmate, made on a chess board', 268, [0,53,99,143,188,220]],
    ['chessClose', 'The same episode, close up', 268, [0,53,99,143,188,220]],
  ], 'Teacher policy in training'),
  wrench: teacherFilms(['Picking up the wrench','First nut','Second nut','Third nut','Fourth nut'], [
    ['wrenchWide', 'First half of the job: four nuts turned half a turn each with a wrench', 1530, [0,31,334,703,1015]],
  ], 'Teacher policy in training'),
  screw: teacherFilms(['Pick up','To the screw','Turning','Laying it down','Moving away'], [
    ['screwWide', 'A screw turned in with a screwdriver until it sits flush', 216, [0,21,49,127,161]],
    ['screwClose', 'The same episode, close up', 216, [0,21,49,127,161]],
  ], 'Teacher policy in training'),
  curves: teacherFilms(['Taking the brush','First sweep','Curved sweep','Third sweep','Moving away'], [
    ['curvesWide', 'Scattered crumbs swept into a dustpan, one sweep curved', 303, [0,45,117,214,251]],
    ['curvesClose', 'The same episode, close up', 303, [0,45,117,214,251]],
  ], 'Teacher policy in training'),
  microscope: teacherFilms(['Taking the slide','Carrying it','Placing it','Focusing','Moving away'], [
    ['microscopeWide', 'A glass slide laid under a microscope, then focused', 159, [0,25,53,79,113]],
    ['microscopeClose', 'The same episode, close up', 159, [0,25,53,79,113]],
  ], 'Teacher policy in training'),
  windup: teacherFilms(['Reaching','Winding','Letting go','Driving off','Stopped'], [
    ['windupFinalWide', 'A toy car wound up by its key, then driving off by itself', 271, [0,32,99,116,207]],
    ['windupFinalClose', 'The same episode, close up', 271, [0,32,99,116,207]],
  ]),
  swipe: teacherFilms(['Sliding the card out','Picking it up','To the terminal','Swiping','Laying it down','Moving away'], [
    ['swipeWide', 'A card picked up, swiped through a terminal and laid down', 110, [0,20,32,46,61,77]],
    ['swipeClose', 'The same episode, close up', 110, [0,20,32,46,61,77]],
  ], 'Teacher policy in training'),
  bowling: teacherFilms(['Picking up the ball','Bowling it','Hitting the pins','All ten down'], [
    ['bowlingWide', 'A strike on a small tabletop bowling lane', 191, [0,51,75,112]],
    ['bowlingClose', 'The same episode, close up', 191, [0,51,75,112]],
  ], 'Teacher policy in training'),
  tomatoes: teacherFilms(['First tomato','Second tomato','Third tomato','Moving away'], [
    ['tomatoesWide', 'Three ripe tomatoes picked and dropped into a basket', 152, [0,19,51,97]],
    ['tomatoesClose', 'The same episode, close up', 152, [0,19,51,97]],
  ], 'Teacher policy in training'),
  orange: teacherFilms(['Taking the orange','Over the juicer','Squeezing','Into the bowl','Moving away'], [
    ['orangeWide', 'Half an orange squeezed on a hand juicer', 179, [0,34,48,115,138]],
    ['orangeClose', 'The same episode, close up', 179, [0,34,48,115,138]],
  ], 'Teacher policy in training'),
  harp: teacherFilms(['Reaching for the strings','Playing the tune','Moving away'], [
    ['odeWide', 'Ode to Joy, all 30 notes right', 664, [0,19,573]],
    ['odeClose', 'The same episode, through the strings', 664, [0,19,573]],
    ['twinkleWide', 'Twinkle Twinkle, all 28 notes right', 645, [0,30,574]],
    ['twinkleClose', 'The same episode, through the strings', 645, [0,30,574]],
    ['harpJingleWide', 'Jingle Bells, all 26 notes right', 638, [0,18,566]],
    ['harpJingleClose', 'The same episode, through the strings', 638, [0,18,566]],
  ]),
  table: teacherFilms(['Glass aside','Plate','Fork turned','Knife','Spoon','Fork','Glass','Moving away'], [
    ['tableFinalWide', 'From a messy table to a set place', 570, [0,54,117,222,311,396,462,514]],
    ['tableFinalClose', 'The same episode, close up', 570, [0,54,117,222,311,396,462,514]],
  ]),
  flowers: teacherFilms(['Tulip','Rose','Ranunculus','Gerbera','Daisy','Moving away'], [
    ['flowersWide', 'Five flowers into a vase', 433, [0,72,133,195,255,318]],
    ['flowersClose', 'The same episode, close up', 433, [0,72,133,195,255,318]],
  ], 'Teacher policy in training'),
  pliers: teacherFilms(['Picking up the pliers','First screw','Second screw','Third screw','Fourth screw','Fifth screw','Sixth screw'], [
    ['pliersWide', 'Six screws picked up with pliers and dropped in a box', 270, [0,29,78,111,139,171,222]],
  ], 'Teacher policy in training'),
  shirt: teacherFilms(['Folding the first sleeve','Folding the second sleeve','Folding up the hem','Moving away'], [
    ['shirtWide', 'Two sleeves, then the hem', 169, [0,44,86,136]],
    ['shirtClose', 'The same episode, close up', 169, [0,44,86,136]],
  ], 'Teacher policy in training'),
  nist: teacherFilms(['Red rod','Blue peg','Yellow rod','Purple peg','Green rod','Teal peg','Orange plug','Moving away'], [
    ['nistWide', 'Seven parts in a row', 1575, [0,265,445,625,860,1010,1285,1515]],
    ['nistSide', 'The same run, from the side', 1575, [0,265,445,625,860,1010,1285,1515]],
  ], 'Teacher policy in training'),
  catch: teacherFilms(['Getting ready','Catching the ball','Carrying it to the bowl','Moving away'], [
    ['catchLeft', 'Thrown from the robot’s left', 149, [0,60,82,98]],
    ['catchRight', 'Thrown from the robot’s right', 150, [0,59,80,97]],
    ['catchFront', 'Thrown from straight ahead', 142, [0,53,75,89]],
  ]),
  baoding: teacherFilms(['Picking up both balls','Turning the palm up','Swapping the balls in the palm','Moving over the dish','Putting them back','Moving away'], [
    ['baodingWide', 'Two balls swap places in the palm', 169, [0,38,69,101,112,126]],
    ['baodingClose', 'The same episode, close up', 169, [0,38,69,101,112,126]],
  ]),
  pipette: teacherFilms(['Picking up the pipette','Drawing up the liquid','Filling three wells','Carrying the pipette back','Hanging it on the stand','Moving away'], [
    ['pipetteWide', 'Three wells filled, then the pipette goes back', 215, [0,42,57,132,152,172]],
    ['pipetteClose', 'The same episode, close up', 215, [0,42,57,132,152,172]],
  ]),
  cucumber: teacherFilms(['Picking up the knife','Moving over the cucumber','Cutting eight slices','Carrying the knife back','Docking the knife','Moving away'], [
    ['cucumberWide', 'Eight slices, then the knife goes back', 241, [0,26,51,172,186,200]],
    ['cucumberClose', 'The same episode, close up', 241, [0,26,51,172,186,200]],
  ]),
  satellite: teacherFilms(['Catching the satellite','Turning it to the port','Docking','Moving away'], [
    ['satelliteWide', 'Caught in the air and docked', 109, [0,31,45,55]],
    ['satelliteClose', 'The same episode, close up', 109, [0,31,45,55]],
  ]),
  labbottle: teacherFilms(['Unscrewing the cap','Setting the cap down','Picking up the tube','Pouring in the beads','Standing the tube back','Fetching the cap','Screwing it back on','Moving away'], [
    ['labBottleWide', 'Opened, filled and closed again', 286, [0,43,77,101,139,164,205,245]],
    ['labBottleClose', 'The same episode, close up', 286, [0,43,77,101,139,164,205,245]],
  ]),
  spray: teacherFilms(['Reaching and lifting','First pull of the trigger','Second pull','Third pull','Standing it back','Moving away'], [
    ['sprayWide', 'Three trigger pulls, aimed at the ring', 106, [0,41,48,55,59,66]],
    ['sprayClose', 'The same episode, close up', 106, [0,41,48,55,59,66]],
  ]),
  wok: teacherFilms(['Reaching for the handle and lifting','Tossing three times','Moving back over the stove','Putting the wok down','Moving away'], [
    ['wokWide', 'Three tosses, all twelve pieces caught', 228, [0,34,79,89,98]],
    ['wokClose', 'The same episode, close up', 228, [0,34,79,89,98]],
  ]),
  soup: withFinal(['Taking the lid off','Taking the ladle','Filling the first bowl','Filling the second bowl','Putting the ladle back','Putting the lid back on','Moving away'], [
    ['soupFinalFront', 'Three pieces in each bowl, lid set down gently', 336, [0,58,107,159,210,242,296]],
    ['soupFinalTop', 'The same episode, from above', 336, [0,58,107,159,210,242,296]],
  ], [
    ['soupCleanFront', 'Two bowls served, ladle and lid back in place', 304, [0,58,94,153,202,226,270]],
    ['soupCleanTop', 'The same episode, from above', 304, [0,58,94,153,202,226,270]],
    ['soupFront', 'Earlier in training: two bowls served, lid back on; the ladle tips over the rim of its holder when picked up', 398, [0,59,113,187,268,298,362]],
    ['soupTop', 'The earlier episode, from above', 398, [0,59,113,187,268,298,362]],
  ]),
  safe: teacherFilms(['Dialling the first number','Dialling the second number','Dialling the third number','Turning the handle','Opening the door','Moving away'], [
    ['safeFront', 'Three numbers dialled, door opened', 221, [0,49,82,111,125,155]],
    ['safeFrontClose', 'The same episode, close up', 221, [0,49,82,111,125,155]],
    ['safeEarlier', 'Another combination, earlier in training', 263, [0,67,112,133,161,188]],
    ['safeEarlierClose', 'The earlier episode, close up', 263, [0,67,112,133,161,188]],
  ], 'Teacher policy in training'),
  tongs: withFinal(['Reaching for the tongs','Picking up the tongs','Serving the first dumpling','Serving the second dumpling','Serving the third dumpling','Laying the tongs down','Moving away'], [
    ['tongsFinalFront', 'Three dumplings from the steamer to the plate', 322, [0,48,55,100,138,186,198]],
    ['tongsFinalClose', 'The same episode, close up', 322, [0,48,55,100,138,186,198]],
  ], [
    ['tongsFront', 'An earlier version of the policy', 228, [0,30,46,67,106,145,159]],
    ['tongsClose', 'The earlier version, close up', 228, [0,30,46,67,106,145,159]],
  ]),
  vinyl: teacherFilms(['Reaching for the record','Lifting the record','Lowering it onto the spindle','Reaching for the tonearm','Setting the needle down','Moving away'], [
    ['vinylFront', 'Record on, needle down', 125, [0,21,36,50,57,72]],
    ['vinylClose', 'The same episode, close up', 125, [0,21,36,50,57,72]],
  ], 'Teacher policy in training'),
  tubes: teacherFilms(['Racking the green tube','Racking the orange tube','Racking the purple tube','Racking the blue tube','Racking the red tube','Racking the yellow tube','Moving away'], [
    ['tubesSix', 'Six scattered test tubes into a rack', 518, [0,101,176,243,310,385,464]],
  ], 'Teacher policy in training · Update 798'),
};
// Close-ups are cropped live from the 4K film itself, so they stay in sync and add no download.
const closeup = figure.querySelector('#closeup'), pen = closeup.getContext('2d');
const toggleCloseup = figure.querySelector('[aria-controls="closeup"]');
let hand, closeupOpen = true;
function drawCloseup(time) {
  if (!hand || closeup.hidden || video.readyState < 2) return;
  // While seeking, the clock is already at the new time but the picture is still the old one.
  if (time === undefined && video.seeking) return;
  time ??= video.currentTime;
  const {path,width} = hand, last = path.length/2 - 1;
  const at = Math.min(last,time*media.fps/step), i = Math.min(last - 1,Math.floor(at));
  const [x,y] = [0,1].map(k => (path[2*i+k] + (at-i)*(path[2*i+2+k] - path[2*i+k]))/1000);
  const side = width*video.videoWidth;
  const size = Math.round(Math.min(side,closeup.clientWidth*win.devicePixelRatio));
  if (closeup.width !== size) closeup.width = closeup.height = size;
  pen.drawImage(video,x*video.videoWidth-side/2,y*video.videoHeight-side/2,side,side,0,0,size,size);
}
function showCloseup() {
  toggleCloseup.hidden = !hand;
  closeup.hidden = !hand || !closeupOpen;
  closeup.classList.toggle('left',Boolean(hand?.left));
  toggleCloseup.setAttribute('aria-checked',String(closeupOpen));
  drawCloseup();
}
toggleCloseup.onclick = () => { closeupOpen = !closeupOpen; showCloseup(); };
if (video.requestVideoFrameCallback) {
  const next = (now,{mediaTime}) => { drawCloseup(mediaTime); video.requestVideoFrameCallback(next); };
  video.requestVideoFrameCallback(next);
  // A frame can be presented just before it may be read, which matters while paused.
  for (const event of ['loadeddata','seeked']) video.addEventListener(event,() => drawCloseup());
}
// Only the music films have sound. It starts off, because browsers don't let a page start with sound.
const toggleSound = figure.querySelector('#sound'), musical = /\/(jingle|ode|twinkle|harpJingle)(Wide|Close)\.mp4$/;
let soundOn = false;
function showSound(src) {
  toggleSound.hidden = !musical.test(src);
  video.muted = toggleSound.hidden || !soundOn;
  toggleSound.textContent = soundOn ? 'Sound on' : 'Turn sound on';
  toggleSound.setAttribute('aria-pressed',String(soundOn));
}
toggleSound.onclick = () => {
  soundOn = !soundOn;
  showSound(video.dataset.clip);
  if (soundOn && video.paused) player.play();
};
let draw, run, frame, episodes;
const player = filmPlayer(figure, (episode, seconds) => {
  run = episode.run;
  if (!run) return; // Standalone films have no matching inset track.
  // Each 4K file has its own decoder clock; the 3D track uses the full run.
  frame = Math.min(episode.end - 1, episode.start + Math.floor(seconds * media.fps + 1e-6));
  if (!twin.hidden) draw(run, frame);
});
figure.querySelector('.transport select').before(toggleCloseup);
// A short stage has no room for its name under the bar. The name still shows above the bar while it plays.
const labels = figure.querySelector('.phases');
function fitLabels() {
  for (const label of labels.children) label.classList.remove('tight');
  const tight = [...labels.children].filter(label => label.scrollWidth > label.clientWidth || label.offsetHeight > 40);
  for (const label of tight) label.classList.add('tight');
}
new ResizeObserver(fitLabels).observe(labels);
const automatic = !win.matchMedia('(prefers-reduced-motion: reduce)').matches &&
  !win.navigator.connection?.saveData;

function showTwin(open) {
  twin.hidden = !open;
  toggleTwin.setAttribute('aria-expanded',String(open));
  if (open) draw(run, frame);
}

toggleTwin.onclick = async () => {
  if (!draw) {
    toggleTwin.disabled = true;
    toggleTwin.textContent = 'Loading 3D…';
    try {
      const module = await import('./twin.mjs?v=6');
      draw = await module.mount(twin);
    } catch (error) {
      console.warn('3D replay unavailable:', error);
      toggleTwin.textContent = '3D unavailable';
      return;
    }
    toggleTwin.disabled = false;
    toggleTwin.textContent = '3D replay';
  }
  if (run) showTwin(twin.hidden);
};

function load(episode, position, autoplay) {
  direct.href = episode.src;
  direct.textContent = `Open ${episode.resolution} ↗`;
  toggleTwin.hidden = !episode.run || !win.WebGL2RenderingContext;
  if (toggleTwin.hidden) showTwin(false);
  video.setAttribute('aria-label',`Play or pause: ${episode.title}`);
  showSound(episode.src);
  if (video.dataset.clip !== episode.src) {
    pen.clearRect(0,0,closeup.width,closeup.height);
    hand = video.requestVideoFrameCallback && hands[episode.src.split('/').pop().replace('.mp4','')];
    showCloseup();
  }
  for (const button of choices.children) {
    button.setAttribute('aria-pressed',String(button.dataset.clip === episode.src));
  }
  if (video.dataset.clip === episode.src) {
    player.seek(position);
    if (autoplay) player.play();
  } else {
    player.load(episode, position, autoplay);
    fitLabels();
  }
}

function episodeButton(episode, index, task) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.clip = episode.src;
  button.textContent = index + 1;
  button.title = `Episode ${index + 1}: ${episode.title} · ${episode.duration.toFixed(1)} s`;
  button.setAttribute('aria-label',button.title);
  button.onclick = () => {
    const hash = episode.run ? `#moment/${task}/${episode.start}` : `#episode/${task}/${index+1}`;
    win.history.replaceState(win.history.state,'',hash);
    load(episode, 0, true);
  };
  return button;
}

// One kind of task shows at a time, so every task fits without scrolling sideways. "All" shows them together.
const groups = [...section.querySelectorAll('.film-group')];
const kinds = section.querySelector('.film-kinds');
const tasks = section.querySelector('.film-tabs');
let everything = false;
function showKind(group) {
  for (const item of groups) item.hidden = !everything && item !== group;
  tasks.classList.toggle('everything',everything);
  for (const [i,button] of [...kinds.children].entries()) {
    button.setAttribute('aria-pressed',String(everything ? i === groups.length : groups[i] === group));
  }
}
for (const group of [...groups,null]) {
  const button = document.createElement('button'), count = document.createElement('small');
  button.type = 'button';
  count.textContent = (group ?? tasks).querySelectorAll('[role=tab]').length;
  button.append(group?.dataset.kind ?? 'All tasks',' ',count);
  button.onclick = () => {
    everything = !group;
    const current = tasks.querySelector('[aria-selected=true]').closest('.film-group');
    showKind(group ?? current);
    if (group && group !== current) group.querySelector('[role=tab]').click();
  };
  kinds.append(button);
}

let initial = true, following = false;
const select = taskTabs(section, tab => {
  showKind(tab.closest('.film-group'));
  const run = tab.dataset.run;
  const film = media.runs[run];
  const single = film && {start:0, end:film.frames, src:tab.getAttribute('href'), title:tab.textContent.trim()};
  episodes = standalone[run] ?? (film.episodes ?? [single]).map(({start,end,src,title}) => {
    const stages = [];
    for (const [frame,label,part] of film.stages) {
      if (frame < start || frame >= end) continue;
      const time = (frame-start)/media.fps;
      if (part === 'Flip') {
        if (stages.at(-1)?.part !== part) stages.push({time,part});
      } else stages.push({time,label,part});
    }
    return {run,start,end,src,title,resolution:'4K',poster:src.replace('.mp4','.webp'),description,duration:(end-start)/media.fps,stages};
  });
  if (run === 'a280') {
    for (const clip of assembly) episodes.push({...clip,description:clip.title});
  }
  if (run === 'hammer') episodes.push(...hammerTeachers);
  choices.hidden = episodes.length < 2;
  choices.replaceChildren(...(choices.hidden ? [] : episodes.map((episode,i) => episodeButton(episode,i,run))));
  if (!following) load(run === 'hammer' ? fastHammer[0] : episodes[0], 0, !initial);
});

// The library owns #watch/ links. These frame numbers belong only to the 4K films.
function followMoment() {
  const match = /^#moment\/(\w+)\/(\d+)$/.exec(win.location.hash) ??
    /^#episode\/(\w+)\/([1-9]\d*)$/.exec(win.location.hash);
  if (!match) return;
  const [,run,raw] = match;
  const byEpisode = match[0].startsWith('#episode/');
  const frame = byEpisode ? 0 : Number(raw);
  if (byEpisode) {
    const count = run === 'hammer' ? media.runs.hammer.episodes.length + hammerTeachers.length
      : run === 'a280' ? 1 + assembly.length : standalone[run]?.length ?? 0;
    if (Number(raw) > count) return;
  } else if (!(frame < media.runs[run]?.frames)) return;
  following = true;
  select(section.querySelector(`[data-run="${run}"]`));
  following = false;
  const episode = byEpisode ? episodes[Number(raw)-1] : episodes.findLast(item => item.run && item.start <= frame);
  load(episode, byEpisode ? 0 : (frame-episode.start)/media.fps, !initial || automatic);
  section.scrollIntoView({behavior:'instant'});
  video.focus({preventScroll:true});
}
win.addEventListener('hashchange',followMoment);
followMoment();
initial = false;

// Don't download a 4K film for a visitor linked directly to a later chapter.
let firstView = true;
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) {
    player.pause();
    return;
  }
  // A direct link may have started the film, and the check above paused it, before the page scrolled here.
  if (firstView && automatic) player.play();
  firstView = false;
}, {threshold:.25}).observe(video);

const paused = new WeakSet();
const visible = new WeakSet();
const closeups = new IntersectionObserver(entries => {
  for (const {target,intersectionRatio} of entries) {
    if (intersectionRatio < .4) {
      visible.delete(target);
      target.pause();
    } else {
      visible.add(target);
      if (automatic && !paused.has(target)) target.play().catch(error => {
        if (!['NotAllowedError','AbortError'].includes(error.name)) console.error(error);
      });
    }
  }
}, {threshold:.4});
for (const clip of document.querySelectorAll('#skills video')) {
  const name = clip.getAttribute('src').split('/').pop().replace('.mp4','');
  const {run,start} = media.details[name];
  const link = document.createElement('a');
  link.href = `#moment/${run}/${start}`;
  link.textContent = `${timestamp(start/media.fps)} ↗`;
  link.setAttribute('aria-label',`${clip.nextElementSibling.textContent} in the full run at ${timestamp(start/media.fps)}`);
  clip.nextElementSibling.append(link);
  clip.onpause = () => { if (visible.has(clip)) paused.add(clip); };
  clip.onplay = () => paused.delete(clip);
  closeups.observe(clip);
}
for (const [i,episode] of hammerTeachers.entries()) {
  const link = document.createElement('a');
  link.href = `#episode/hammer/${media.runs.hammer.episodes.length + i + 1}`;
  link.textContent = `${episode.title} ↑`;
  document.querySelector('#hammer [data-teacher]').append(link);
}
for (const episode of media.runs.hammer.episodes ?? []) {
  const link = document.createElement('a');
  link.href = `#moment/hammer/${episode.start}`;
  link.textContent = `${episode.title} ↑`;
  document.querySelector('#hammer .episode-links').append(link);
}
for (const link of document.querySelectorAll('#skills a[href^="#moment/"], #skills a[href^="#episode/"]')) {
  link.onclick = event => {
    // Returning to the same timestamp doesn't dispatch a second hashchange.
    if (link.hash !== win.location.hash || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    followMoment();
  };
}
