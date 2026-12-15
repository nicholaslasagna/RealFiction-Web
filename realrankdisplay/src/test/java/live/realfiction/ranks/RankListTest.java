package live.realfiction.ranks;

import static org.junit.jupiter.api.Assertions.*;
import java.util.ArrayList;
import java.util.List;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

class RankListTest {
    @Test void onlyAlreadyDisplayedCurrentLabelsAreEligible() {
        for (int mask = 0; mask <= 3; mask++) {
            var visible = TabNames.decorate(Component.text("Nickname"), mask);
            for (int current = 0; current <= 3; current++) {
                assertEquals(mask != 0 && mask == current, RankList.matches(visible, current));
            }
        }
    }

    @Test void boundedPagesAndInvalidInput() {
        assertEquals(1, RankList.pageNumber(new String[0]));
        assertEquals(12, RankList.pageNumber(new String[]{"12"}));
        for (String invalid : List.of("-1", "0", "1.5", "999999999999", "who", "1 2")) {
            assertEquals(0, RankList.pageNumber(new String[]{invalid}));
        }
        assertEquals(0, RankList.pageNumber(new String[]{"1", "2"}));
        var plain = PlainTextComponentSerializer.plainText();
        List<Component> names = new ArrayList<>();
        assertTrue(plain.serialize(RankList.render(names, 1)).contains("No rank tags"));
        for (int i = 9; i > 0; i--) names.add(Component.text("Name" + i));
        assertTrue(plain.serialize(RankList.render(names, 1)).endsWith("Name8\nNext: /ranklist 2"));
        assertTrue(plain.serialize(RankList.render(names, 99999)).endsWith("(2/2)\nName9"));
    }
}
