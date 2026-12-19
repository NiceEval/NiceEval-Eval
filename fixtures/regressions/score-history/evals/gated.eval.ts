import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
export default defineScoreEval({
  test(t) {
    t.score(50);
    t.check(false, equals(true)).gate().score(50).label("引用必须能定位");
  },
});
