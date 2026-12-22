// The word list behind categoryFromName (ADR 0020). Only data: how a name is
// matched is in match.ts.
//
// - A German entry matches at the end of a word: "milch" finds "Hafermilch".
//   The longest entry wins, so "kokosmilch" beats "milch".
// - "=ei" matches only as a whole word. That is for short words, or ones
//   that end other words by accident.
// - English entries always match as whole words, so they have no "=".
// - An entry with spaces is a phrase: these words in this order.
// - Case, umlauts and simple endings (-n, -en, -e, -er, -s, -es) do not
//   count: "apfel" finds "Äpfel". English plurals in "-ies" need an entry.
// - "other" holds words that look like a category but are not: "Preis" ends
//   in "Reis".
// - Misspellings are listed where they are common.
//
// Every new word can catch names it is not meant for. Run match.spec.ts after
// a change: it holds several hundred items with their categories.

import type { ItemCategory } from './categories'

export const GERMAN_WORDS: Record<ItemCategory, string> = {
  produce: `
    ananas, apfel, aprikose, artischocke, aubergine, avocado, banane, bärlauch, basilikum, beere,
    =bete, birne, blaubeere, blumenkohl, =bohnen, brokkoli, brombeere, champignon, chicorée, chili,
    chilischote, clementine, dattel, dill, drilling, edamame, endivie, =erbsen, erdbeere,
    esskastanie, feige, fenchel, gemüse, granatapfel, grapefruit, gurke, heidelbeere, himbeere,
    hokkaido, ingwer, johannisbeere, kaki, karotte, kartoffel, kirsche, kiwi, knobi, knoblauch,
    knoblauchzehe, kohl, kohlrabi, kokosnuss, koriander, =kräuter, kresse, kürbis, =lauch, limette,
    litschi, =mais, maiskolben, mandarine, mango, mangold, maracuja, marone, melone, minze,
    mirabelle, möhre, mungosprosse, nektarine, obst, orange, pampelmuse, papaya, paprika, pastinake,
    peperoni, petersilie, pfifferling, pfirsich, pflaume, physalis, pilz, pomelo, porree,
    preiselbeere, quitte, radicchio, radieschen, rettich, rhabarber, romanesco, rosmarin, =rübe,
    rucola, salat, salbei, schalotte, schnittlauch, seitling, sellerie, sojasprosse, spargel,
    spinat, =sprossen, stachelbeere, steckrübe, suppengrün, süßkartoffel, thymian, tomate,
    topinambur, traube, weintraube, wirsing, zitrone, zitronengras, zitronenmelisse, zucchini,
    zuckermais, zuckerschote, zwetschge, zwiebel,
    grüne bohnen, pak choi,
    avokado, bananne, brokoli, gurcke, zuchini, zwibel`,
  bakery: `
    bagel, baguette, berliner, breze, brezel, brioche, brot, brötchen, ciabatta, croissant, donut,
    fladenbrot, focaccia, hefezopf, hörnchen, knäckebrot, krapfen, kuchen, laugenstange, muffin,
    nussecke, pita, plunder, pumpernickel, schnecke, schrippe, semmel, stollen, strudel, toast,
    torte, tortilla, wrap, zwieback,
    bröchten`,
  meat: `
    aufschnitt, bacon, braten, bulette, burger, cabanossi, cevapcici, chorizo, dorade, =ente, filet,
    fisch, fleisch, forelle, frikadelle, =gans, garnele, geflügel, gulasch, gyros, hack,
    hackbällchen, hackfleisch, hähnchen, hähnchenbrust, hähnchenschenkel, hering, huhn, hühnchen,
    kabeljau, kasseler, kassler, keule, kotelett, krabbe, lachs, =lamm, leberkäse, leberwurst,
    lyoner, makrele, matjes, mett, mortadella, muschel, prosciutto, =pute, putenbrust, =rind,
    rinderhack, rinderknochen, rippchen, rollmops, roulade, salami, scampi, schenkel, schinken,
    schinkenwürfel, schnitzel, schwein, shrimp, speck, speckwürfel, steak, suppenknochen, truthahn,
    =wiener, wurst, würstchen, zander,
    hackfleich`,
  chilled: `
    aioli, ayran, bioei, blätterteig, brie, burrata, butter, buttermilch, camembert, cheddar,
    edamer, =ei, =eier, eiersalat, eigelb, eiweiß, emmentaler, feta, fleischsalat, freilandei,
    frischkäse, fruchtzwerg, gnocchi, gorgonzola, gouda, haferdrink, halloumi, hefe, hühnerei,
    hummus, hüttenkäse, joghurt, joghurtdrink, kartoffelsalat, käse, kefir, krautsalat, mandeldrink,
    margarine, mascarpone, maultasche, milch, molke, mozzarella, mürbeteig, nudelsalat, oatly,
    obatzda, parmesan, pecorino, philadelphia, pizzateig, pudding, quark, reisdrink, ricotta, sahne,
    sauerrahm, schlagsahne, schmand, schupfnudel, seitan, skyr, sojadrink, spätzle, sushi, teig,
    tempeh, tilsiter, tiramisu, tofu, tortellini, tortelloni, tsatsiki, tzatziki, vollmilch, zaziki,
    crème double, crème fraîche, grana padano, mousse au chocolat,
    jogurt, jogurth, mozarella`,
  pantry: `
    ahornsirup, amaranth, apfelmus, aroma, aufstrich, backmischung, backpulver, balsamico, bouillon,
    bratensaft, bratöl, brei, brühe, brühwürfel, buchweizen, bulgur, butterschmalz, cappuccino,
    chiasamen, chilipulver, chutney, cornflakes, cornichon, couscous, cumin, curry, currypaste,
    currypulver, dicksaft, dosenmilch, dressing, erdnussbutter, espresso, espressobohne,
    espressokapsel, essig, essigessenz, essiggurke, flocken, flohsamen, fruchtmus, fusilli,
    gelatine, gelee, gewürz, gewürzgurke, glasur, götterspeise, granola, grieß, grünkern,
    haferflocken, haferkleie, hanfsamen, himalayasalz, hirse, honig, jodsalz, kaffee, kaffeebohne,
    kaffeefilter, kaffeekapsel, kaffeepad, kakao, kakaobutter, kakaopulver, kapern, kardamom,
    kartoffelpüree, kartoffelstärke, ketchup, kichererbse, kidneybohne, kloß, knoblauchpulver,
    knödel, kokosmilch, kokosöl, kokosraspel, kondensmilch, konfitüre, kräutersalz, kreuzkümmel,
    kümmel, kürbiskern, kurkuma, kuvertüre, lasagneblatt, lasagneplatte, lebensmittelfarbe,
    leinsamen, linse, lorbeer, lorbeerblatt, maggi, maisstärke, majoran, makkaroni, mandelblättchen,
    mandelmus, =mandeln, mandelstift, marmelade, marzipan, matcha, mayo, mayonnaise, meersalz, mehl,
    milchpulver, milchreis, =mus, muskat, muskatnuss, müsli, natron, nudel, nusscreme, nutella, öl,
    olive, olivenöl, orangeat, oregano, paniermehl, panko, paprikapulver, passata, pasta, paste,
    penne, perlzwiebel, pesto, pfeffer, pflaumenmus, pinienkern, polenta, porridge, puddingpulver,
    quinoa, ramen, rapsöl, reis, remoulade, risotto, rosenwasser, rosine, röstzwiebel, safran,
    sahnesteif, =salz, sambal, sardine, sauce, sauerkraut, schokocreme, semmelbrösel, senf, sesam,
    sesamöl, silberzwiebel, sirup, sojasoße, sonnenblumenkern, sonnenblumenöl, soße, spaghetti,
    speisesalz, speisestärke, sriracha, steinsalz, stevia, streusel, suppe, süßstoff, tabasco,
    tacoshell, tagliatelle, tahini, tee, teebeutel, thunfisch, tomatenmark, tortenboden, tortenguss,
    trockenfrucht, trockenhefe, trockenobst, trockenpflaume, vanilleextrakt, vanilleschote,
    vanillezucker, vanillin, wasabi, zimt, zimtstange, zitronat, zucker,
    balsamico creme, garam masala, gehackte tomaten, geschälte tomaten, italienische kräuter,
    kräuter der provence, saure gurke, weiße bohnen,
    kaffe, spagetti`,
  snacks: `
    bonbon, cashew, cashewkern, chip, cracker, dinkelstange, erdnuss, flips, fruchtgummi, gebäck,
    grissini, gummibär, gummibärchen, haribo, hirsekringel, käsestange, kaugummi, keks, lakritz,
    lakritzschnecke, löffelbiskuit, lolli, lutscher, macadamia, makrone, marshmallow, milka, nachos,
    nuss, osterei, pistazie, popcorn, praline, pringles, riegel, salzbrezel, salzstange, schokoei,
    schokokuss, schokolade, snack, snickers, spekulatius, studentenfutter, =süßes, süßigkeit,
    toffifee, twix, überraschungsei, waffel, weinbrandbohne, weingummi, zuckerwatte,
    mon cheri, tortilla chips,
    schoklade`,
  drinks: `
    amaretto, aperol, bier, bionade, champagner, cola, drink, eistee, energydrink, fanta, getränk,
    =gin, kola, kombucha, likör, limo, limonade, milchshake, mineralwasser, nektar, pepsi, pils,
    pilsner, prosecco, radler, riesling, =rosé, =rum, saft, schnaps, schorle, =sekt, smoothie,
    spezi, sprite, sprudel, tequila, =tonic, volvic, wasser, wein, whiskey, whisky, wodka,
    capri sun, club mate, ginger ale, red bull`,
  drugstore: `
    abschminktuch, aftersun, anfangsmilch, aspirin, augentropfen, babybrei, babymilch, babynahrung,
    babyöl, babypuder, badeöl, badesalz, badeschaum, binde, bodybutter, bodylotion, =creme, deo,
    deoroller, desinfektionsmittel, duschbad, duschgel, feuchttuch, fieberthermometer, folgemilch,
    franzbranntwein, fusscreme, gesichtscreme, gesichtsmaske, gesichtswasser, haarfarbe, haargel,
    haarkur, haaröl, haarspray, haarwachs, haftcreme, handcreme, hautcreme, hautöl, hustensaft,
    hustensirup, kondom, kontaktlinse, körpermilch, körperöl, labello, lippenbalsam, lippenpflege,
    lippenpflegestift, lippenstift, massageöl, mizellenwasser, mückenspray, mundspülung, mundwasser,
    nachtcreme, nagelfeile, nagellack, nagelschere, nasentropfen, nivea, ohrenstäbchen, pampers,
    parfüm, peeling, pflaster, rasiercreme, rasierer, rasiergel, rasierklinge, rasierschaum,
    rasierwasser, reinigungsmilch, salbe, schaumbad, schnuller, schutzcreme, seife, shampoo,
    sheabutter, slipeinlage, sonnencreme, sonnenmilch, sonnenöl, spülung, tablette, tagescreme,
    tampon, taschentuch, teebaumöl, tempo, =vitamin, waschgel, waschlappen, watte, wattepad,
    wattestäbchen, wimperntusche, windel, wundcreme, zahnbürste, zahncreme, zahnpasta, zahnpaste,
    zahnseide,
    kölnisch wasser, make up, pre milch,
    schampoo`,
  household: `
    allzwecktuch, alufolie, anzünder, backpapier, batterie, besen, bodentuch, butterbrotpapier,
    einmalhandschuh, entkalker, feuerzeug, fleckenentferner, fleckensalz, frischhaltefolie, futter,
    gefrierbeutel, gefriertüte, geschirrspültab, geschirrtuch, glühbirne, grillkohle,
    gummihandschuh, hundefutter, hundekeks, hundekuchen, hundesnack, katzenfutter, katzenmilch,
    katzensnack, katzenstreu, kauknochen, kerze, klarspüler, klobürste, klopapier, klostein, kohle,
    küchenkrepp, küchenpapier, küchenrolle, küchentuch, lappen, leckerchen, leckerli, lenor,
    mikrofasertuch, mopp, müllbeutel, müllsack, mülltüte, persil, putzlappen, putzmittel, putztuch,
    raumspray, regeneriersalz, reiniger, sagrotan, scheuermilch, schuhcreme, schwamm, serviette,
    spülbürste, spüli, spülmaschinensalz, spülmaschinentab, spülmaschinentablette, spülmittel,
    spülsalz, spültuch, staubsaugerbeutel, staubtuch, streichholz, teelicht, toilettenbürste,
    toilettenpapier, wäscheklammer, wäschestärke, waschmittel, waschpulver, wcstein, weichspüler,
    zahnstocher, zewa,
    destilliertes wasser, led birne, wc stein`,
  frozen: `
    beereis, eis, eiscreme, eistorte, eiswürfel, fischstäbchen, flammkuchen, frühlingsrolle,
    kartoffelecke, kartoffelpuffer, kroketten, magnum, nugget, pizza, pommes, rahmspinat,
    reibekuchen, rösti, sorbet, tiefkühlpizza, wassereis,
    chicken nugget`,
  other: `
    ausweis, automaten, einkaufschip, =eisen, frottee, genuss, gleis, heizöl, hinweis, insekt,
    klappen, krawatte, kreis, lampenöl, maschinenöl, mikrochip, motoröl, poolnudel, preis, =reise,
    sägemehl, schlappen, schlauch, speicherchip, streusalz, toaster, türriegel, video, zündkerze`,
}

export const ENGLISH_WORDS: Record<ItemCategory, string> = {
  produce: `
    apple, apricot, asparagus, banana, basil, beetroot, berries, blackberries, blueberries,
    broccoli, cabbage, carrot, cauliflower, celery, cherries, cherry, chilli, chive, coriander,
    corn, courgette, cranberries, cucumber, eggplant, fruit, garlic, ginger, grape, kale, leek,
    lemon, lettuce, lime, melon, mint, mushroom, nectarine, onion, parsley, parsnip, pea, peach,
    pear, pepper, pineapple, plum, potato, pumpkin, radish, raspberries, raspberry, rosemary, salad,
    scallion, shallot, spinach, sprout, squash, strawberries, strawberry, sweetcorn, thyme, tomato,
    turnip, veg, vegetable, veggies, watermelon,
    fresh herbs, green beans, runner beans, soup vegetables`,
  bakery: `
    bread, bun, cake, crumpet, doughnut, loaf, pastries, pastry, pie, roll, scone,
    burger bun, garlic bread, hot dog bun`,
  meat: `
    anchovies, beef, chicken, cod, duck, fish, gammon, haddock, ham, lamb, meat, meatball, mince,
    pepperoni, pork, prawn, salmon, sausage, trout, turkey, veal`,
  chilled: `
    cheese, cream, custard, egg, milk, paneer, yoghurt, yogurt,
    almond milk, cottage cheese, puff pastry, sour cream`,
  pantry: `
    bean, breadcrumb, caper, cereal, chickpea, cinnamon, cocoa, coffee, cornflour, cornstarch,
    flour, gravy, herbs, honey, jam, lentil, marmalade, mustard, noodle, nutmeg, oat, oatmeal, oats,
    oil, pickle, raisin, rice, salsa, salt, seasoning, soup, spice, stock, sugar, sweetener, syrup,
    tea, tuna, turmeric, vinegar, yeast,
    almond butter, apple sauce, baking powder, baking soda, black pepper, bread crumbs, chia seed,
    chicken broth, chicken soup, chicken stock, chilli flakes, chocolate spread, coconut milk,
    coconut oil, coffee filter, condensed milk, dried herbs, fish sauce, fruit tea, hot chocolate,
    lemon curd, maple syrup, peanut butter, pumpkin seed, sesame seed, stock cube, sunflower seed,
    tartare sauce, tomato puree, vanilla extract, vanilla pod, vanilla sugar`,
  snacks: `
    almond, biscuit, candies, candy, chocolate, cookie, crackers, crisps, liquorice, lollipop, nut,
    peanut, pretzel, sweets, walnut,
    cereal bar, chewing gum, chocolate chip, gummy bears, ice cream cone, jelly beans,
    milk chocolate, rice cake, trail mix`,
  drinks: `
    ale, beer, champagne, cider, coke, juice, lager, lemonade, liqueur, soda, vodka, water, wine,
    iced tea, tonic water`,
  drugstore: `
    conditioner, deodorant, diaper, lipstick, lotion, makeup, moisturiser, moisturizer, mouthwash,
    nappies, nappy, perfume, plaster, razor, soap, sunscreen, tissue, toothbrush, toothpaste, wipes,
    baby food, baby oil, bath salts, body butter, body lotion, contact lens, cotton bud, cotton pad,
    cotton swab, cough syrup, dental floss, face cream, hair gel, hair spray, hand cream, hand soap,
    nail polish, shaving cream, shaving foam, shower gel, sun cream, wet wipes`,
  household: `
    battery, bleach, candle, charcoal, cleaner, detergent, firelighter, lighter, matches, napkin,
    softener, sponge,
    aluminium foil, baking paper, bin bag, bin liner, cat food, cat litter, cling film, cling wrap,
    dish soap, dishwasher salt, dishwasher tablet, dog biscuit, dog food, freezer bag, garbage bag,
    greaseproof paper, kitchen foil, kitchen roll, kitchen towel, laundry detergent, light bulb,
    paper towel, pet food, plastic wrap, rubber gloves, scouring pad, tea light, tea towel,
    tin foil, toilet cleaner, toilet paper, toilet roll, trash bag, washing powder,
    washing up liquid`,
  frozen: `
    fries, popsicle,
    fish finger, fish stick, ice cream, ice cube, ice lollies, ice lolly, oven chips`,
  other: `
    cooker, grater, grinder, knife, machine, maker, mug, peeler, plate, squeezer, voucher,
    water bottle`,
}
