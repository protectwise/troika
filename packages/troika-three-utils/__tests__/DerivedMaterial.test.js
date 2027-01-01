import { MeshBasicMaterial } from 'three'
import { createDerivedMaterial } from '../src/DerivedMaterial.js'

function createShaderInfo() {
  return {
    vertexShader: '',
    fragmentShader: '',
    uniforms: {}
  }
}

describe('DerivedMaterial onBeforeCompile', () => {
  test('does not recurse when a clone is assigned the original internal handler', () => {
    const customMaterial = createDerivedMaterial(new MeshBasicMaterial(), {})
    const clonedMaterial = customMaterial.clone()
    clonedMaterial.onBeforeCompile = customMaterial.onBeforeCompile

    expect(() => {
      clonedMaterial.onBeforeCompile(createShaderInfo(), {})
    }).not.toThrow()
  })

  test('does not recurse when assigned another derived material internal handler', () => {
    const customMaterial = createDerivedMaterial(new MeshBasicMaterial(), {})
    const otherMaterial = createDerivedMaterial(new MeshBasicMaterial(), {})
    otherMaterial.onBeforeCompile = customMaterial.onBeforeCompile

    expect(() => {
      otherMaterial.onBeforeCompile(createShaderInfo(), {})
    }).not.toThrow()
  })

  test('still invokes a user handler once with the derived material as scope', () => {
    const material = createDerivedMaterial(new MeshBasicMaterial(), {})
    let callbackScope
    const userHandler = jest.fn(function () {
      callbackScope = this
    })
    material.onBeforeCompile = userHandler
    const shaderInfo = createShaderInfo()

    material.onBeforeCompile(shaderInfo, {})

    expect(userHandler).toHaveBeenCalledTimes(1)
    expect(userHandler).toHaveBeenCalledWith(shaderInfo)
    expect(callbackScope).toBe(material)
  })
})
