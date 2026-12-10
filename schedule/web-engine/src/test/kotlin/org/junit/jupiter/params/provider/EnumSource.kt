package org.junit.jupiter.params.provider

import kotlin.reflect.KClass

@Target(AnnotationTarget.FUNCTION)
annotation class EnumSource(val value: KClass<out Enum<*>>)
