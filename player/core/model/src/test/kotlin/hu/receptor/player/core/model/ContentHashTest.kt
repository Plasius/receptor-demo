package hu.receptor.player.core.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

class ContentHashTest {

    private val hex = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"

    @Test
    fun `parses the bare hex the server actually sends`() {
        // docs/spec-notes.md §1: contentHash is bare, despite what player-api.md shows.
        assertThat(ContentHash.parse(hex).hex).isEqualTo(hex)
    }

    @Test
    fun `parses the sha256-prefixed form the spec document claims`() {
        assertThat(ContentHash.parse("sha256:$hex").hex).isEqualTo(hex)
    }

    @Test
    fun `parses the quoted ETag form`() {
        // The media endpoint sends ETag: "<bare hex>", quotes included.
        assertThat(ContentHash.parse("\"$hex\"").hex).isEqualTo(hex)
    }

    @Test
    fun `normalises case so lookups cannot miss on capitalisation`() {
        assertThat(ContentHash.parse(hex.uppercase()).hex).isEqualTo(hex)
    }

    @Test
    fun `rejects wrong length`() {
        assertThat(ContentHash.parseOrNull(hex.dropLast(1))).isNull()
        assertThat(ContentHash.parseOrNull(hex + "0")).isNull()
        assertThat(ContentHash.parseOrNull("")).isNull()
    }

    @Test
    fun `rejects non-hex characters`() {
        assertThat(ContentHash.parseOrNull("z" + hex.drop(1))).isNull()
    }

    @Test
    fun `rejects a playlistVersion mistakenly passed as a content hash`() {
        // The whole point of the type split. A prefixed value of the right length parses,
        // but anything else about a playlistVersion should not.
        assertThat(ContentHash.parseOrNull("sha256:not-a-hash")).isNull()
    }

    @Test
    fun `equal hashes are equal regardless of input form`() {
        assertThat(ContentHash.parse("sha256:${hex.uppercase()}"))
            .isEqualTo(ContentHash.parse("\"$hex\""))
    }

    @Test
    fun `serializes as bare hex`() {
        val json = Json.encodeToString(ContentHash.serializer(), ContentHash.parse(hex))
        assertThat(json).isEqualTo("\"$hex\"")
    }

    @Test
    fun `deserializing a malformed hash throws rather than caching unverifiable bytes`() {
        val thrown = runCatching {
            Json.decodeFromString(ContentHash.serializer(), "\"deadbeef\"")
        }.exceptionOrNull()
        assertThat(thrown).isNotNull()
    }
}
