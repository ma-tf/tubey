import bunnyOriginal from "@assets/examples/bunny-original.avif";
import bunnyThumb from "@assets/examples/bunny-thumb.avif";
import bunny from "@assets/examples/bunny.avif";
import catOriginal from "@assets/examples/cat-original.avif";
import catThumb from "@assets/examples/cat-thumb.avif";
import cat from "@assets/examples/cat.avif";
import juiceOriginal from "@assets/examples/juice-original.avif";
import juiceThumb from "@assets/examples/juice-thumb.avif";
import juice from "@assets/examples/juice.avif";
import kartOriginal from "@assets/examples/kart-original.avif";
import kartThumb from "@assets/examples/kart-thumb.avif";
import kart from "@assets/examples/kart.avif";
import lakeOriginal from "@assets/examples/lake-original.avif";
import lakeThumb from "@assets/examples/lake-thumb.avif";
import lake from "@assets/examples/lake.avif";
import newyearOriginal from "@assets/examples/newyear-original.avif";
import newyearThumb from "@assets/examples/newyear-thumb.avif";
import newyear from "@assets/examples/newyear.avif";
import springOriginal from "@assets/examples/spring-original.avif";
import springThumb from "@assets/examples/spring-thumb.avif";
import spring from "@assets/examples/spring.avif";
import tulipsOriginal from "@assets/examples/tulips-original.avif";
import tulipsThumb from "@assets/examples/tulips-thumb.avif";
import tulips from "@assets/examples/tulips.avif";
import wikipetanOriginal from "@assets/examples/wikipetan-original.avif";
import wikipetanThumb from "@assets/examples/wikipetan-thumb.avif";
import wikipetan from "@assets/examples/wikipetan.avif";

const CC0 = { label: "CC0", url: "https://creativecommons.org/publicdomain/zero/1.0/" };
const BY_3 = { label: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" };
const BY_4 = { label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" };
const BY_SA_4 = { label: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" };

const COMMONS = "https://commons.wikimedia.org/wiki/File:";

export type Example = {
  title: string;
  subject: string;
  thumbnail: string;
  result: string;
  original: string;
  credit: string;
  source: string;
  licence: { label: string; url: string };
  shareAlike?: boolean;
};

export const EXAMPLE_GROUPS: readonly { name: string; examples: readonly Example[] }[] = [
  {
    name: "Photos",
    examples: [
      {
        title: "Cat portrait",
        subject: "A tabby and white cat looking into the camera",
        thumbnail: catThumb,
        result: cat,
        original: catOriginal,
        credit: "Anton Petrov",
        source: `${COMMONS}Cat_portrait_(Unsplash).jpg`,
        licence: CC0,
      },
      {
        title: "Sparks Lake sunset",
        subject: "Mountains and a pink sky reflected in a lake",
        thumbnail: lakeThumb,
        result: lake,
        original: lakeOriginal,
        credit: "Jameel Hyder",
        source: `${COMMONS}Sparks_Lake_Sunset_(230942727).jpeg`,
        licence: CC0,
      },
      {
        title: "Tulip field",
        subject: "Rows of red tulips under a blue sky",
        thumbnail: tulipsThumb,
        result: tulips,
        original: tulipsOriginal,
        credit: "Filio",
        source: `${COMMONS}Tulip_Field_Tulips_Red_Holland_Nature_Flowers.jpg`,
        licence: CC0,
      },
    ],
  },
  {
    name: "Drawings",
    examples: [
      {
        title: "Wikipe-tan looking for references",
        subject: "A blue-haired cartoon librarian surrounded by books",
        thumbnail: wikipetanThumb,
        result: wikipetan,
        original: wikipetanOriginal,
        credit: "痛 (Wikipe-tan was created by Kasuga)",
        source: `${COMMONS}Wikipetan_looking_for_references.jpg`,
        licence: BY_SA_4,
        shareAlike: true,
      },
      {
        title: "Happy New Year 2019!",
        subject: "A young witch and a cat conjuring glowing serpents shaped like 2019",
        thumbnail: newyearThumb,
        result: newyear,
        original: newyearOriginal,
        credit: "David Revoy",
        source: "https://www.davidrevoy.com/article659/happy-new-year-2019",
        licence: BY_4,
      },
      {
        title: "Juicy",
        subject: "A witch and a cat sipping from a giant orange",
        thumbnail: juiceThumb,
        result: juice,
        original: juiceOriginal,
        credit: "David Revoy",
        source: `${COMMONS}David_Revoy_-_Pepper%26Carrot_-_October_Ink_Artworks_2017_(week_4)_-_Juicy_(CROPPED).jpg`,
        licence: BY_4,
      },
    ],
  },
  {
    name: "3D",
    examples: [
      {
        title: "Big Buck Bunny",
        subject: "Three animated rodents on a grassy slope",
        thumbnail: bunnyThumb,
        result: bunny,
        original: bunnyOriginal,
        credit: "(c) copyright Blender Foundation | www.bigbuckbunny.org",
        source: `${COMMONS}Big.Buck.Bunny.-.Frank.Rinky.Gimera.png`,
        licence: BY_3,
      },
      {
        title: "Spring",
        subject: "An animated child and a small dog on a sunlit mountain path",
        thumbnail: springThumb,
        result: spring,
        original: springOriginal,
        credit: "Blender Institute",
        source: `${COMMONS}SpringOpenMovie-final_scene.jpg`,
        licence: BY_SA_4,
        shareAlike: true,
      },
      {
        title: "SuperTuxKart",
        subject: "A kart racing towards a start banner on a sandy track",
        thumbnail: kartThumb,
        result: kart,
        original: kartOriginal,
        credit: "SuperTuxKart development team",
        source: `${COMMONS}Supertuxkart-0.9-screenshot-2.jpg`,
        licence: BY_3,
      },
    ],
  },
];
