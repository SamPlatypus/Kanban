package com.teamscheduler.engine.model

/**
 * The skill tags that people, agents and tasks share. Members are given skills from this list (plus
 * any custom skill typed in), tasks name the skills they need, and the scheduler matches the two by tag.
 * Tags are stored the way [normalize] writes them, so "Prompt  Engineering" and "prompt engineering" match.
 */
object Skills {
    /** The fixed choices, in the order the pickers list them. */
    val PRESET: List<String> = listOf(
        "coding",
        "design",
        "creative",
        "images",
        "research",
        "audio",
        "prompt engineering",
        "project management",
        "beta testing",
        "other",
    )

    private val whitespace = Regex("\\s+")

    /** The stored form of a tag: trimmed, lower case, single spaces. */
    fun normalize(skill: String): String = skill.trim().lowercase().replace(whitespace, " ")

    fun normalize(skills: Collection<String>): Set<String> = skills.map(::normalize).filter { it.isNotEmpty() }.toSet()

    /** Custom skills as typed: commas or semicolons separate several. */
    fun parse(text: String): Set<String> = normalize(text.split(',', ';'))

    fun isPreset(skill: String): Boolean = normalize(skill) in PRESET

    /** "prompt engineering" → "Prompt engineering". */
    fun label(skill: String): String = normalize(skill).replaceFirstChar { it.uppercaseChar() }

    /** Labels in picker order: preset skills first, in their order, then custom ones A–Z. */
    fun labels(skills: Collection<String>): List<String> = ordered(normalize(skills)).map(::label)

    /** Preset skills in their list order, then the rest A–Z. */
    fun ordered(skills: Collection<String>): List<String> {
        val set = normalize(skills)
        return PRESET.filter { it in set } + (set - PRESET.toSet()).sorted()
    }

    /** Every custom skill the board already uses: on members, tasks and recurring work. */
    fun custom(state: BoardState): List<String> {
        val used = buildSet {
            state.members.forEach { addAll(it.skills) }
            state.tasks.forEach { addAll(it.requiredSkills) }
            state.series.forEach { addAll(it.requiredSkills) }
        }
        return (normalize(used) - PRESET.toSet()).sorted()
    }

    /** What a skill picker offers: the preset list, then the custom skills in use on the board. */
    fun options(state: BoardState): List<String> = PRESET + custom(state)

    /** Share of the [required] tags that [has] covers, 0..1; 1 when nothing is required. */
    fun coverage(required: Collection<String>, has: Collection<String>): Double {
        val need = normalize(required)
        if (need.isEmpty()) return 1.0
        val got = normalize(has)
        return need.count { it in got }.toDouble() / need.size
    }

    /** The [required] tags that [has] lacks, in picker order. */
    fun missing(required: Collection<String>, has: Collection<String>): List<String> = ordered(normalize(required) - normalize(has))
}
