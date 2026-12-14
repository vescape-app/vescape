import Foundation

func nonBooleanNumber(_ value: Any?) -> NSNumber? {
  guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
  return number
}
